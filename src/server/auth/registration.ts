/**
 * Registro. SIN ENUMERACION, y sin oraculo por TIEMPO: si la direccion ya existe es un
 * no-op silencioso, y el coste temporal es el MISMO exista o no la cuenta. La
 * verificacion por email es la barrera antifraude, asi que el registro NO crea sesion:
 * hay que verificar primero.
 *
 * Dos decisiones clave contra los ataques de enumeracion:
 *  1. TIEMPO: `hashPassword` (argon2, ~cientos de ms, el coste dominante) se calcula
 *     SIEMPRE, antes de tocar la BD. Si primero mirasemos si el email existe y solo
 *     entonces hasheasemos, "email nuevo" tardaria cientos de ms mas que "email
 *     existente" y eso, medido, revelaria que cuentas existen. El coste extra por
 *     hashear siempre esta acotado por REGISTER_PER_IP.
 *  2. CARRERA: no hay `findUnique`-luego-`create` (dos peticiones simultaneas con el
 *     mismo email nuevo colarian ambas y una reventaria con un 500). Insertamos directo
 *     y la restriccion UNIQUE de `email` decide; si choca en EMAIL (P2002 = ya existe, o
 *     carrera) es el no-op silencioso. Un P2002 en OTRA constraint unica se relanza (ver
 *     `esViolacionUnicaDeEmail`): no ocultar un fallo real tras "te enviamos un correo".
 *
 * Recibe el PrismaClient por parametro (testeable).
 */
import { VERIFICACION_IDENTIDAD_EXIGIDA } from "@/config/constants";
import { Prisma } from "@/generated/prisma/client";
import type { PrismaClient } from "@/generated/prisma/client";
import type { Idioma } from "@/lib/formato";
import { avisoVerificacionRegistro } from "@/lib/notificaciones";
import { objetivoDeViolacionUnica } from "@/server/db/errores";
import { avisarCuentaExistente } from "@/server/services/aviso-cuenta-existente";
import { requestEmailVerification } from "@/server/services/email-verification";
import { emitirAviso } from "@/server/services/notificaciones";
import { referentePorCodigo } from "@/server/services/referidos";

import { generarCodigoReferido } from "./codigo-referido";
import { generarHandle, HANDLE_MAX_INTENTOS } from "./handle";
import { hashPassword } from "./password";

/**
 * ¿Es un P2002 causado por la constraint UNICA de `email`? SOLO ese caso es el no-op
 * silencioso del registro. User tiene otra columna unica (`username`, ahora SIEMPRE
 * asignado en el alta, ver mas abajo); si el alta viola OTRA constraint unica que NO sea
 * la colision de handle (que se reintenta), NO debe tragarse en silencio (el usuario veria
 * "te hemos enviado un correo" sin que exista cuenta): se relanza.
 */
export function esViolacionUnicaDeEmail(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  return /email/i.test(objetivoDeViolacionUnica(e));
}

/**
 * ¿Es un P2002 causado por la constraint UNICA de `username`? Es el caso RECUPERABLE del alta:
 * el handle auto-generado ha chocado con uno ya existente -> se regenera y se reintenta (acotado).
 * NO es un error a mostrar al usuario (el handle es interno en el registro; se personaliza luego).
 */
export function esViolacionUnicaDeUsername(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  return /username/i.test(objetivoDeViolacionUnica(e));
}

/**
 * Lo mismo para `referralCode`: el codigo auto-generado ha chocado. Tambien RECUPERABLE (se regenera
 * y se reintenta) y tampoco es un error que ver el usuario — el codigo es interno hasta que entra en
 * su perfil.
 */
export function esViolacionUnicaDeCodigoReferido(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return false;
  return /referralCode/i.test(objetivoDeViolacionUnica(e));
}

export async function registerUser(
  db: PrismaClient,
  input: {
    email: string;
    password: string;
    /**
     * Fecha de nacimiento DECLARADA. Quien llama ya ha comprobado la puerta de edad: aqui no se
     * vuelve a comprobar a proposito, para que no haya DOS sitios que decidan quien entra y puedan
     * discrepar. El unico sitio que decide es la ruta (ver `declaraEdadMinima`).
     */
    birthDate: Date;
    /**
     * CUANDO acepto los terminos. Obligatorio en el alta: sin casilla no hay registro, asi que
     * aqui no es opcional — si lo fuera, una via de alta nueva podria crear cuentas sin consentir
     * y nada lo notaria.
     */
    terminosAceptadosEn: Date;
    appUrl: string;
    /**
     * LA PREFERENCIA DEL NAVEGADOR (P7), ya validada (`preferenciaDelNavegador`, la misma lectura del
     * login): se guarda en `User.idioma` EN EL MISMO INSERT —sin un UPDATE despues, que añadiria
     * trabajo de BD solo al camino del correo nuevo (ver `argon2-antes-de-mirar`)—. `null`: sin elegir.
     */
    idiomaElegido: Idioma | null;
    /**
     * EL IDIOMA DE LA PAGINA desde la que se registra (la cookie `df-idioma` validada; sin ella,
     * castellano). Solo para el correo de verificacion, y solo si no hay `idiomaElegido`.
     */
    idiomaDeLaPagina: Idioma;
    now?: Date;
    /**
     * Codigo de invitacion del enlace por el que llego (`?ref=`), si lo hay. Se RESUELVE aqui: un
     * codigo con mala forma, inexistente o de una cuenta suspendida se ignora y el alta sigue. Que
     * el enlace fuera bueno no puede ser condicion para poder registrarse.
     */
    refCode?: string | null;
  },
  // `generarHandle` inyectable SOLO para test (forzar una colision de handle y ver el reintento).
  // Produccion usa el generador real por defecto.
  deps: { generarHandle?: () => string; generarCodigoReferido?: () => string } = {},
): Promise<void> {
  const nuevoHandle = deps.generarHandle ?? generarHandle;
  const nuevoCodigo = deps.generarCodigoReferido ?? generarCodigoReferido;
  // Normalizacion en la capa de aplicacion (no depender de la collation de MariaDB).
  const email = input.email.trim().toLowerCase();

  // Hashear SIEMPRE y ANTES de mirar la BD: el coste dominante (argon2) es igual exista
  // o no la cuenta, asi no hay diferencia de tiempo que delate cuentas existentes.
  const passwordHash = await hashPassword(input.password);

  // Insertar directo; la UNIQUE de `email` decide (cierra tambien la carrera de dos registros
  // simultaneos del mismo email: uno crea, el otro choca -> P2002). El `username` se auto-genera
  // (handle NEUTRAL; nunca NULL) y, si choca con uno existente, se REGENERA y se reintenta (acotado):
  // no hay findUnique-luego-create, la constraint es el arbitro.
  // EL REFERENTE se resuelve ANTES de crear, y es lo unico que se escribe de la invitacion. Se fija
  // en el INSERT y no se toca nunca mas: no hay ninguna otra escritura de `referredById` en todo el
  // codigo, asi que "no se puede cambiar despues" no es una regla que alguien tenga que respetar —
  // es que no existe la puerta. Y auto-referirse es imposible por construccion: en este punto la
  // cuenta del invitado todavia no existe, asi que su id no puede ser el del referente.
  const referredById = await referentePorCodigo(db, input.refCode ?? null);

  let userId: string;
  for (let intento = 0; ; intento++) {
    try {
      ({ id: userId } = await db.user.create({
        data: {
          email,
          username: nuevoHandle(),
          referralCode: nuevoCodigo(),
          referredById,
          passwordHash,
          birthDate: input.birthDate,
          terminosAceptadosEn: input.terminosAceptadosEn,
          emailVerified: null, // sin verificar: sin acciones con efectos
          idioma: input.idiomaElegido,
        },
        select: { id: true },
      }));
      break; // creado
    } catch (e) {
      // Choque en `email` -> SIN enumeracion, pero NO en silencio: se avisa al DUEÑO de esa
      // direccion (el unico con derecho a saber que existe la cuenta). Sin esto, la pantalla decia
      // "te hemos enviado un correo" y no habiamos enviado nada — Junior lo encontro en produccion.
      // Ver `services/aviso-cuenta-existente` (tope de uno por cuenta y dia).
      if (esViolacionUnicaDeEmail(e)) {
        await avisarCuentaExistente(db, {
          email,
          motivo: "REGISTRO",
          appUrl: input.appUrl,
          ahora: input.now ?? new Date(),
        });
        return;
      }
      // Choque en `username` o en `referralCode` -> el valor aleatorio ya existia; se regeneran los
      // dos y se reintenta (acotado). La constraint es el arbitro; nunca findUnique-luego-create.
      const recuperable = esViolacionUnicaDeUsername(e) || esViolacionUnicaDeCodigoReferido(e);
      if (recuperable && intento < HANDLE_MAX_INTENTOS - 1) continue;
      // Cualquier otra cosa (o agotar los reintentos) es un fallo real: no ocultarlo.
      throw e;
    }
  }

  // EL AVISO DE QUE HABRA QUE VERIFICAR LA IDENTIDAD (PV3), en la campana: SOLO con la puerta
  // encendida (apagada seria prometer algo que el servidor no hace) y solo aqui, en la cuenta NUEVA
  // de una persona (el alta de empresa va por otro camino y no participa). Uno por cuenta: su clave es
  // la propia cuenta, asi que un reintento no lo duplica (y un reintento con el mismo correo ya ni
  // llega aqui: es el choque de `email` de arriba). La frase la compone `componerAviso` al pintar, en
  // el idioma de quien lo lee. Va DESPUES del hash, como todo lo que toca la BD.
  if (VERIFICACION_IDENTIDAD_EXIGIDA) {
    await emitirAviso(db, userId, avisoVerificacionRegistro(userId));
  }

  // Solo si la cuenta es NUEVA se encola el correo de verificacion (enlace desde appUrl).
  // El encolado es un INSERT ligero (~ms), despreciable frente al coste de argon2 que ya
  // pagan por igual ambos caminos, asi que no reintroduce un oraculo de tiempo medible.
  // EN QUE IDIOMA (P7): el que se acaba de guardar; si no, el de la pagina; si no, castellano.
  await requestEmailVerification(db, {
    email,
    appUrl: input.appUrl,
    idioma: input.idiomaElegido ?? input.idiomaDeLaPagina,
    now: input.now,
  });
}
