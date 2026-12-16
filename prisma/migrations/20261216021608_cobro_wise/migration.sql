-- PCI: el pais del banco, la moneda en que se recibe y el tipo de cuenta de Wise, en claro (no
-- identifican a nadie; los datos van cifrados en datosPago). NULL = metodo de antes de Wise, por
-- completar. La retirada guarda su copia. Solo columnas nuevas y nulables: repetible sin datos.

-- AlterTable
ALTER TABLE `PaymentMethod` ADD COLUMN `moneda` CHAR(3) NULL,
    ADD COLUMN `pais` CHAR(2) NULL,
    ADD COLUMN `tipoCuenta` VARCHAR(40) NULL;

-- AlterTable
ALTER TABLE `Withdrawal` ADD COLUMN `monedaCobro` CHAR(3) NULL,
    ADD COLUMN `paisCobro` CHAR(2) NULL,
    ADD COLUMN `tipoCuenta` VARCHAR(40) NULL;
