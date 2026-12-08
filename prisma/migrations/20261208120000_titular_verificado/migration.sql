-- PV4: el titular del IBAN contra la identidad verificada, y «un IBAN, una cuenta».
--
-- ADITIVA: tres columnas en `PaymentMethod`, una en `Withdrawal` y la tabla `IbanHuella`. El código
-- anterior no lee ni escribe ninguna (insertaba métodos sin `ibanHuella`: por eso la columna nace con
-- un DEFAULT que se quita al final, ver abajo).
--
-- `PaymentMethod.verificacionId`: la aprobación contra la que se comprobó el titular (NULL = sin
-- comprobar). `titularRevisionDesde`: no nulo = lo revisa un admin. Los métodos de hoy quedan sin
-- comprobar y sin revisión: el worker los compara al arrancar (`rellenarHuellasIban`) y, si no, la
-- siguiente aprobación de esa persona los revalida. Hasta entonces no se cobra con ellos (falla cerrada).
--
-- `PaymentMethod.ibanHuella`: HMAC del IBAN con una clave derivada de PAGOS_SECRET. SQL NO PUEDE
-- CALCULARLA (no tiene la clave, y no debe tenerla), así que los métodos que ya existen nacen con la
-- cadena vacía y los rellena un paso IDEMPOTENTE del worker al arrancar (`rellenarHuellasIban`: descifra,
-- calcula, liga el IBAN a la cuenta que lo usó primero). El DEFAULT '' existe solo para esas filas: se
-- quita en esta misma migración, así que todo alta nueva tiene que traer su huella. El CHECK deja la
-- columna en dos formas: vacía (pendiente de relleno) o 64 hexadecimales.
--
-- `Withdrawal.verificacionId`: copia, al pedir la retirada, de la aprobación contra la que estaba
-- comprobado el titular (como `datosPago` es copia del destino). El panel la enseña.
--
-- `IbanHuella`: cada cuenta bancaria ligada a la primera cuenta que la usó, para siempre (borrar el
-- método no borra la fila). La clave primaria es la huella: dos altas simultáneas las resuelve el índice.

-- AlterTable
ALTER TABLE `PaymentMethod` ADD COLUMN `ibanHuella` CHAR(64) NOT NULL DEFAULT '',
    ADD COLUMN `titularRevisionDesde` DATETIME(3) NULL,
    ADD COLUMN `verificacionId` VARCHAR(191) NULL;

-- Las filas de antes ya tienen su '': a partir de aquí, sin DEFAULT (un alta sin huella es un error).
ALTER TABLE `PaymentMethod` ALTER COLUMN `ibanHuella` DROP DEFAULT;

ALTER TABLE `PaymentMethod` ADD CONSTRAINT `PaymentMethod_ibanHuella_forma`
    CHECK (`ibanHuella` = '' OR `ibanHuella` REGEXP '^[0-9a-f]{64}$');

-- AlterTable
ALTER TABLE `Withdrawal` ADD COLUMN `verificacionId` VARCHAR(191) NULL;

-- CreateTable
CREATE TABLE `IbanHuella` (
    `huella` CHAR(64) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `pista` VARCHAR(16) NOT NULL,
    `creadaEn` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `IbanHuella_userId_idx`(`userId`),
    PRIMARY KEY (`huella`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `PaymentMethod_titularRevisionDesde_id_idx` ON `PaymentMethod`(`titularRevisionDesde`, `id`);

-- CreateIndex
CREATE INDEX `PaymentMethod_ibanHuella_idx` ON `PaymentMethod`(`ibanHuella`);

-- AddForeignKey
ALTER TABLE `PaymentMethod` ADD CONSTRAINT `PaymentMethod_verificacionId_fkey` FOREIGN KEY (`verificacionId`) REFERENCES `VerificacionIdentidad`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `IbanHuella` ADD CONSTRAINT `IbanHuella_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Withdrawal` ADD CONSTRAINT `Withdrawal_verificacionId_fkey` FOREIGN KEY (`verificacionId`) REFERENCES `VerificacionIdentidad`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
