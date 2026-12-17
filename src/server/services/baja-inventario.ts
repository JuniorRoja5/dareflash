/**
 * EL INVENTARIO DE DATOS (PBC): qué pasa con CADA columna de la base de datos cuando una persona borra
 * su cuenta. Es la fuente que leen el borrado (`baja-cuenta.ts`) y sus tests, y la respuesta a «¿qué
 * guardáis de mí y qué hacéis con ello?».
 *
 * CUATRO TRATOS, y nada más:
 *  - BORRA: el dato desaparece (la fila entera o el valor). `como` dice cuál de las dos.
 *  - ANONIMIZA: la fila se queda y el valor pasa a uno neutro (NULL, un tombstone, cero con su fila
 *    de ledger). `como` dice a cuál.
 *  - CONSERVA: el dato se queda, ligado a un id que ya no nombra a nadie. SIEMPRE con su porqué: una
 *    obligación (contabilidad, antifraude, moderación) o un hecho que otras personas siguen viendo
 *    (el resultado de un reto cerrado).
 *  - NO_PERSONAL: no dice nada de una persona (un contador, una fecha técnica, el catálogo de ciudades).
 *
 * ┌─ UNA COLUMNA SIN CLASIFICAR ES ROJO ─────────────────────────────────────────────────────────────┐
 * │ `tests/baja-inventario` lee `prisma/schema.prisma` y exige que cada columna de cada modelo esté    │
 * │ aquí, y que aquí no haya ninguna que el esquema ya no tenga. Añadir un dato a la base sin decidir │
 * │ qué pasa con él cuando su dueño se va no compila en CI.                                            │
 * └────────────────────────────────────────────────────────────────────────────────────────────────────┘
 *
 * LO QUE NO VIVE EN LA BASE DE DATOS (Bunny, Didit, Stripe, el proveedor de correo, los logs) está al
 * final de este fichero, en `FUERA_DE_LA_BD`, con lo que se hace con cada uno.
 *
 * Una cuenta de EMPRESA, o con un rol distinto de USER, no se borra por esta vía (soporte): por eso las
 * tablas del portal de empresa se CONSERVAN con ese porqué.
 */

export type Trato =
  | { trato: "BORRA"; como: string }
  | { trato: "ANONIMIZA"; como: string }
  | { trato: "CONSERVA"; porque: string }
  | { trato: "NO_PERSONAL" };

export interface TablaInventario {
  /** Qué pasa con las FILAS de la persona en esta tabla. */
  filas: string;
  columnas: Record<string, Trato>;
}

const borra = (como: string): Trato => ({ trato: "BORRA", como });
const anonimiza = (como: string): Trato => ({ trato: "ANONIMIZA", como });
const conserva = (porque: string): Trato => ({ trato: "CONSERVA", porque });
const NO_PERSONAL: Trato = { trato: "NO_PERSONAL" };

/** Varias columnas con el mismo trato: `todas("a b c", t)`. */
function todas(nombres: string, t: Trato): Record<string, Trato> {
  return Object.fromEntries(nombres.split(/\s+/).map((n) => [n, t]));
}

const PSEUDONIMO =
  "el id de una cuenta borrada: ya no lleva a ningún nombre, correo ni foto (los anonimiza el borrado)";
const CONTABLE =
  "registro contable de solo inserción: el saldo es la suma de estas filas y la reconciliación lo comprueba";
const EMPRESA =
  "es de una cuenta de empresa, que no se borra por esta vía (soporte): esta pieza no la toca";
const RESULTADO =
  "el resultado de un reto cerrado es un hecho que ven los demás: el top no se reordena (sale «Cuenta eliminada»)";

export const INVENTARIO: Record<string, TablaInventario> = {
  User: {
    filas:
      "la fila SE QUEDA (soft delete): los ledgers, los votos y los resultados apuntan a ella. Sus datos personales se anonimizan",
    columnas: {
      id: conserva("la fila se queda: los ledgers, votos y resultados de reto apuntan a este id"),
      email: anonimiza(
        "NULL: libera la dirección (UNIQUE) para que pueda volver a registrarse con ella",
      ),
      ...todas("emailVerified emailPendiente", anonimiza("NULL")),
      username: anonimiza(
        "tombstone `del_<aleatorio>`: la columna es NOT NULL y el handle humano queda libre",
      ),
      displayName: anonimiza("NULL"),
      image: anonimiza("NULL, y el fichero `{id}.webp` se borra del volumen de avatares"),
      ...todas("bio website instagram youtube passwordHash", anonimiza("NULL")),
      referralCode: anonimiza(
        "un código nuevo aleatorio: los enlaces que pegó en redes dejan de atribuir altas a nadie",
      ),
      referredById: conserva(
        "quién le invitó es un hecho del alta; los puntos que se pagaron por él no se deshacen",
      ),
      role: NO_PERSONAL,
      puedeCrearRetos: NO_PERSONAL,
      birthDate: anonimiza("NULL"),
      terminosAceptadosEn: conserva(
        "con qué versión de los términos se trató a la cuenta, por si hay una reclamación",
      ),
      ...todas(
        "pointsBalance walletBalanceCents boostBalance",
        anonimiza(
          "0, con su fila de ledger BAJA_CUENTA (nunca un UPDATE suelto): la reconciliación sigue cuadrando",
        ),
      ),
      victoriasTotales: conserva("caché de `ChallengeResult`, que se conserva (resultado)"),
      ...todas("rachaInicioEn rachaUltimoEn colorNombre zonaHoraria idioma", anonimiza("NULL")),
      scoreAutoridad: NO_PERSONAL,
      deletedAt: conserva("ES la marca del borrado: toda vista pública filtra por ella"),
      bannedAt: conserva(
        "una cuenta suspendida también puede borrarse; que lo estaba es material de moderación",
      ),
      esCuentaEmpresa: NO_PERSONAL,
      ...todas(
        "identidadAprobadaId identidadAprobadaEntorno identidadMenorEn identidadDuplicadaEn nombreVerificadoCifrado",
        anonimiza("NULL (el nombre verificado, cifrado, se va con ella)"),
      ),
      createdAt: conserva("cuándo existió la cuenta: sin ella el resto de filas no se explican"),
      updatedAt: NO_PERSONAL,
    },
  },

  Account: {
    filas: "se BORRAN (el enlace con Google): sin ellas ya no se puede entrar con esa cuenta",
    columnas: todas(
      "id userId type provider providerAccountId refresh_token access_token expires_at token_type scope id_token session_state",
      borra("la fila"),
    ),
  },

  Session: {
    filas: "se BORRAN todas: el borrado cierra la sesión en todos los dispositivos",
    columnas: todas(
      "id sessionToken userId expires createdAt lastSeenAt geoPais geoEstado geoCiudadId",
      borra("la fila"),
    ),
  },

  VerificationToken: {
    filas:
      "se BORRAN las de su dirección (y la pendiente de confirmar), de cualquier propósito: un enlace viejo no sirve para nada",
    columnas: todas("identifier token expires purpose", borra("la fila")),
  },

  Video: {
    filas:
      "se quedan en REMOVED (dejan de verse en todas partes) y se encola el borrado del objeto en Bunny, uno por vídeo; los que ya retiró la moderación se conservan en Bunny como material (como hace el barrido de huérfanos)",
    columnas: {
      id: conserva("las participaciones, comentarios y likes de otros apuntan a él (FK Restrict)"),
      userId: conserva(PSEUDONIMO),
      bunnyVideoId: conserva(
        "el objeto se borra en Bunny (job BUNNY_DELETE_VIDEO) salvo si lo retiró la moderación, que es material; el GUID queda para saber qué se borró",
      ),
      status: anonimiza("REMOVED: fuera del feed, del perfil, del buscador y de los retos"),
      title: anonimiza("NULL: es texto suyo"),
      ...todas(
        "durationSec failureReason thumbnailFileName category reemplazaSubmissionId commentCount likeCount ocultoAutoEn descartadoEn createdAt updatedAt",
        NO_PERSONAL,
      ),
    },
  },

  Challenge: {
    filas:
      "no son de la persona: los crea el admin (y una cuenta con rol distinto de USER no se borra por aquí)",
    columnas: {
      createdById: conserva("siempre es un admin, que no se borra por esta vía"),
      ...todas(
        "id title description category status eliminacionProgramadaEn deletedAt slug publicCode coverImage rules winnersCount nivelMinimo soloVip esPatrocinado sponsorNombre sponsorLogo comisionBps minParticipaciones closedAt motivoCierre premiadosEn prizeAmountCents prizeCurrency startsAt deadline createdAt updatedAt scoreAutoridad empresaId pagoRecibidoEn",
        NO_PERSONAL,
      ),
    },
  },

  Submission: {
    filas:
      "en un reto SIN CERRAR se retira (REMOVED, motivo DUENO), como cuando borra su vídeo: deja de competir y nunca cobra un premio. En uno CERRADO se queda tal cual: es su resultado",
    columnas: {
      id: conserva("los votos y los resultados apuntan a ella"),
      userId: conserva(PSEUDONIMO),
      challengeId: NO_PERSONAL,
      videoId: NO_PERSONAL,
      status: anonimiza(
        "REMOVED en los retos sin cerrar; intacta en los cerrados (" + RESULTADO + ")",
      ),
      retiradaMotivo: anonimiza("DUENO en las que se retiran"),
      retiradaEn: anonimiza("el momento del borrado, en las que se retiran"),
      ...todas("voteCount createdAt updatedAt", NO_PERSONAL),
    },
  },

  ChallengeResult: {
    filas: "se CONSERVAN: " + RESULTADO,
    columnas: {
      userId: conserva(PSEUDONIMO),
      ...todas("id challengeId submissionId rank prizeAmountCents currency createdAt", NO_PERSONAL),
    },
  },

  RankingMensual: {
    filas:
      "se CONSERVAN (caché de ChallengeResult); la cuenta borrada no sale en el ranking (USUARIO_VISIBLE)",
    columnas: {
      userId: conserva(PSEUDONIMO),
      ...todas("id periodo victorias actualizadoEn", NO_PERSONAL),
    },
  },

  Vote: {
    filas:
      "se CONSERVAN sin nombre: el voto es material antifraude de un reto y sigue contando donde lo puso",
    columnas: {
      userId: conserva(PSEUDONIMO),
      ipHash: conserva(
        "antifraude del voto; ya caduca sola a los 90 días (VOTO_IPHASH_RETENCION_MS), con o sin borrado",
      ),
      ...todas("id submissionId challengeId createdAt", NO_PERSONAL),
    },
  },

  PointsLedger: {
    filas: "se CONSERVAN, y se añade una fila BAJA_CUENTA que deja el saldo a 0",
    columnas: {
      userId: conserva(CONTABLE),
      nota: conserva("la escribe el equipo en un ajuste: es su traza, no un dato de la persona"),
      ...todas("id delta reason refType refId idempotencyKey createdAt", NO_PERSONAL),
    },
  },

  WalletLedger: {
    filas: "se CONSERVAN, y se añade un DEBIT de baja que deja el monedero a 0 (la renuncia)",
    columnas: {
      userId: conserva(CONTABLE),
      ...todas(
        "id amountCents currency entryType status idempotencyKey refType refId createdAt",
        NO_PERSONAL,
      ),
    },
  },

  BoostLedger: {
    filas: "se CONSERVAN, y se añade una fila BAJA_CUENTA que deja los Boost a 0",
    columnas: {
      userId: conserva(CONTABLE),
      nota: conserva("la escribe el equipo en un ajuste: es su traza, no un dato de la persona"),
      ...todas(
        "id delta reason amountCents currency refType refId idempotencyKey createdAt",
        NO_PERSONAL,
      ),
    },
  },

  PaymentMethod: {
    filas: "se BORRAN: el IBAN cifrado y su titular desaparecen",
    columnas: todas(
      "id userId metodo datosPago pista createdAt verificacionId titularRevisionDesde ibanHuella pais moneda tipoCuenta",
      borra("la fila"),
    ),
  },

  IbanHuella: {
    filas:
      "se CONSERVAN: «un IBAN, una cuenta» es permanente (PV4). Ni el IBAN ni el titular están aquí, solo su huella",
    columnas: {
      huella: conserva(
        "antifraude: sin ella, borrar la cuenta y crear otra liberaría el IBAN para cobrar dos veces",
      ),
      userId: conserva(PSEUDONIMO),
      pista: conserva(
        "los últimos caracteres, para que el admin reconozca la cuenta al desligarla",
      ),
      creadaEn: NO_PERSONAL,
    },
  },

  DocumentoHuella: {
    filas:
      "se CONSERVAN (antifraude, PDC): ni el número, ni el tipo, ni el país del documento están aquí, solo su huella. Dejan de ser la viva: ya no bloquean a nadie",
    columnas: {
      huella: conserva(
        "antifraude: el panel avisa si el mismo documento vuelve en otra cuenta («ya estuvo en una cuenta borrada»)",
      ),
      huellaViva: anonimiza(
        "NULL: el documento deja de estar en una cuenta viva, y la misma persona puede volver a verificarse con él",
      ),
      userId: conserva(PSEUDONIMO),
      verificacionId: conserva("qué verificación la trajo, para marcar su fila en el panel"),
      ...todas("id creadaEn", NO_PERSONAL),
    },
  },

  VerificacionIdentidad: {
    filas:
      "se CONSERVAN (no guardan nada del documento) y se encola el borrado de cada sesión que siga viva en Didit",
    columnas: {
      userId: conserva(PSEUDONIMO),
      diditSessionId: conserva(
        "con él se borra la sesión en Didit (VERIFICACION_SINCRONIZAR ve la cuenta borrada y purga)",
      ),
      siguiente: NO_PERSONAL,
      ...todas(
        "id entorno estado creadaEn estadoEn decididaEn purgadaEn sincronizadaEn",
        NO_PERSONAL,
      ),
    },
  },

  Withdrawal: {
    filas:
      "se CONSERVAN las terminadas (con una en curso no se puede borrar), SIN `datosPago` (destino y titular): importe, moneda, fechas, estado y pista son la prueba de un pago hecho",
    columnas: {
      userId: conserva(CONTABLE),
      // PDC (16 dic): a dónde se pagó y el titular (los dos dentro de este cifrado) se BORRAN con la
      // cuenta. La prueba contable del pago es el resto de la fila y su ledger.
      datosPago: borra(
        "el valor (NULL): la cuenta de destino y su titular, cifrados, se van con la cuenta",
      ),
      pista: conserva("los últimos caracteres del destino, con la retirada"),
      // PCI: el país del banco, la moneda en que se recibió y el tipo de cuenta de Wise; parte de «a
      // dónde se pagó», como `datosPago`, pero sin identificar la cuenta.
      ...todas(
        "paisCobro monedaCobro tipoCuenta",
        conserva("a qué país y en qué moneda se pagó, con la retirada"),
      ),
      motivoRechazoTexto: conserva("lo escribe el equipo al rechazar: es su traza"),
      procesadaPorId: conserva("quién del equipo la procesó"),
      // PQA-1: la referencia del banco que escribe el equipo al pagarla; identifica la transferencia,
      // no a la persona, y es la prueba contable del pago.
      referenciaPago: conserva(CONTABLE),
      ...todas(
        "id amountCents currency status metodo idempotencyKey procesadaEn motivoRechazo verificacionId createdAt updatedAt",
        NO_PERSONAL,
      ),
    },
  },

  BoostPlaza: {
    filas: "no son de nadie: los huecos del escaparate",
    columnas: todas("id carril posicion libreDesde activacionId", NO_PERSONAL),
  },

  BoostActivation: {
    filas:
      "se CONSERVAN (historial de Boost gastados); una vigente deja de enseñarse porque el escaparate filtra cuentas borradas",
    columnas: {
      userId: conserva(CONTABLE),
      ...todas("id startsAt expiresAt createdAt carril", NO_PERSONAL),
    },
  },

  Report: {
    filas:
      "las que HIZO se conservan sin nombre (cuentan para el umbral de lo que denunció); las que apuntan a su contenido siguen su curso en moderación",
    columnas: {
      reporterId: conserva(
        "una denuncia es material de moderación: sin el id, el umbral de tres denunciantes distintos dejaría de contar",
      ),
      ...todas("id targetType targetId reason status createdAt", NO_PERSONAL),
    },
  },

  AuditLog: {
    filas:
      "se CONSERVAN: lo que hizo el EQUIPO (no la persona) y el propio borrado (CUENTA_BORRADA, solo el id)",
    columnas: {
      actorId: conserva("quién del equipo actuó; en CUENTA_BORRADA, el id de la cuenta borrada"),
      targetId: conserva(PSEUDONIMO),
      metadata: conserva(
        "ids, importes, pistas de 4 caracteres y las notas del equipo; nunca un correo, un nombre ni un handle",
      ),
      ...todas("id action targetType createdAt", NO_PERSONAL),
    },
  },

  Job: {
    filas:
      "los que se encolan para el borrado (Bunny, Didit, el correo de confirmación) y los de antes caducan con la poda de jobs",
    columnas: {
      payload: conserva(
        "un correo pendiente lleva su dirección hasta enviarse; los terminados se podan (JOB_DONE_RETENTION_DAYS)",
      ),
      lastError: conserva("solo la clase del fallo (sanearError), nunca el mensaje ni datos"),
      ...todas(
        "id type status runAt attempts maxAttempts lockedAt lockedBy idempotencyKey createdAt",
        NO_PERSONAL,
      ),
    },
  },

  RateLimit: {
    filas: "caducan solas: la poda borra las ventanas pasadas",
    columnas: {
      key: conserva(
        "un HMAC de la IP o del id, nunca en claro; la ventana caduca en minutos u horas",
      ),
      ...todas("id windowStart count", NO_PERSONAL),
    },
  },

  DescuadreSaldo: {
    filas: "se CONSERVAN: la historia de un incidente contable",
    columnas: {
      cuentaId: conserva(CONTABLE),
      ...todas(
        "id tipoCuenta saldo motivo valorGuardado sumaLedger detalle claveAbierta detectadoEn resueltoEn",
        NO_PERSONAL,
      ),
    },
  },

  SystemState: {
    filas: "no son de nadie",
    columnas: todas("key value updatedAt", NO_PERSONAL),
  },

  Notification: {
    filas:
      "se BORRAN las suyas, y en las bandejas de OTROS las que llevan su handle (COMENTARIO de sus comentarios, TOQUE suyos): el handle queda libre y otra persona podría cogerlo",
    columnas: todas("id userId tipo refType refId datos leidaEn createdAt", borra("la fila")),
  },

  Comment: {
    filas: "se BORRAN, y el contador del vídeo baja en la misma transacción",
    columnas: todas(
      "id videoId userId texto retiradoEn retiradoMotivo ocultoAutoEn descartadoEn createdAt",
      borra("la fila"),
    ),
  },

  Announcement: {
    filas: "no son de la persona: los escribe el admin",
    columnas: {
      createdBy: conserva("siempre es un admin, que no se borra por esta vía"),
      ...todas("id texto audiencia targetCount idempotencyKey createdAt", NO_PERSONAL),
    },
  },

  Like: {
    filas: "se BORRAN, y el contador del vídeo baja en la misma transacción",
    columnas: todas("id userId videoId createdAt", borra("la fila")),
  },

  Subscription: {
    filas:
      "con una suscripción VIP que se sigue cobrando no se puede borrar (primero se cancela); la fila cancelada se conserva",
    columnas: {
      userId: conserva(CONTABLE),
      stripeCustomerId: conserva(
        "la referencia del cobro en Stripe, que guarda sus facturas por obligación legal",
      ),
      stripeSubscriptionId: conserva("la referencia de la suscripción en Stripe, ya cancelada"),
      ...todas("id plan estado periodoFin canceladaEn createdAt updatedAt", NO_PERSONAL),
    },
  },

  Empresa: {
    filas: "no se tocan: " + EMPRESA,
    columnas: todas(
      "id ownerUserId nombre tipoCuenta tipoNegocio estado paisIso ciudadTexto personaContacto webUrl redes direccion fiscalId fiscalPaisIso verificadaEn verificadaPor motivoRechazo notaInterna creditosSaldo createdAt updatedAt",
      conserva(EMPRESA),
    ),
  },

  RetoSolicitud: {
    filas: "no se tocan: " + EMPRESA,
    columnas: todas(
      "id empresaId estado title description rules category prizeAmountCents startsAt deadline winnersCount sponsorLogo motivoRechazo notaInterna revisadaPor revisadaEn challengeId createdAt updatedAt",
      conserva(EMPRESA),
    ),
  },

  CreditoLedger: {
    filas: "no se tocan: " + EMPRESA,
    columnas: todas(
      "id empresaId delta reason publicidadId dia refType refId idempotencyKey nota createdAt",
      conserva(EMPRESA),
    ),
  },

  Publicidad: {
    filas: "no se tocan: " + EMPRESA,
    columnas: todas(
      "id empresaId estado nombre alcance ciudadId estadoCodigo imagen texto destinoUrl fechaInicio diasContratados creditosPorDia activadaEn pausadaEn terminadaEn ocultoAutoEn descartadoEn retiradaMotivo retiradaNota retiradaPor retiradaEn createdAt updatedAt",
      conserva(EMPRESA),
    ),
  },

  PublicidadPais: {
    filas: "segmentación de un anuncio",
    columnas: todas("publicidadId paisIso", NO_PERSONAL),
  },

  PublicidadCiudad: {
    filas: "segmentación de un anuncio",
    columnas: todas("publicidadId ciudadId", NO_PERSONAL),
  },

  ZonaOcupacion: {
    filas: "el cupo de anuncios por zona y día",
    columnas: todas("id zonaClave dia posicion publicidadId createdAt", NO_PERSONAL),
  },

  Ciudad: {
    filas: "el catálogo de GeoNames",
    columnas: todas(
      "id nombre nombreAscii paisIso estadoCodigo estadoNombre latitud longitud poblacion",
      NO_PERSONAL,
    ),
  },

  AforoZonaDia: {
    filas: "un recuento agregado de personas por zona y día, sin ids",
    columnas: todas("alcance zona dia personas updatedAt", NO_PERSONAL),
  },

  PublicidadMetricaDia: {
    filas: "vistas y clics de un anuncio por día, sin ids",
    columnas: todas("publicidadId dia vistas clics updatedAt", NO_PERSONAL),
  },
};

/**
 * LO QUE NO VIVE EN NUESTRA BASE DE DATOS: dónde más hay datos de una persona, y qué hace el borrado
 * con cada sitio. Sin test que lo ate (no hay columna que leer): es la lista para revisar a mano al
 * añadir un proveedor.
 */
export const FUERA_DE_LA_BD: Record<string, string> = {
  Bunny:
    "sus vídeos (la imagen y la voz de la persona). El borrado encola BUNNY_DELETE_VIDEO por cada uno; el worker los borra y un 404 cuenta como hecho.",
  Didit:
    "las sesiones de verificación (documento, prueba de vida, cara). Ya se purgan al decidirse; las que sigan vivas se borran con VERIFICACION_SINCRONIZAR, que con la cuenta borrada solo purga.",
  Stripe:
    "el cliente y sus pagos (correo, tarjeta, facturas) de Boost y VIP. NO se toca: Stripe los guarda por obligación legal y borrar un cliente no es reversible. Pendiente de decisión.",
  "Proveedor de correo":
    "las direcciones a las que se escribió y lo que se envió, con la retención del proveedor. Lo nuestro (el Job) se poda; lo suyo no se borra desde aquí.",
  "Volumen de avatares": "el fichero `{id}.webp`. Se borra al terminar el borrado.",
  "Logs del servidor":
    "ids de cuenta y rutas, nunca correos ni mensajes de error con datos (sanearError). Rotan con Docker.",
  "Copias de seguridad":
    "las copias cifradas de la base de días anteriores tienen la cuenta como estaba. Caducan con su retención; no se reescriben.",
};
