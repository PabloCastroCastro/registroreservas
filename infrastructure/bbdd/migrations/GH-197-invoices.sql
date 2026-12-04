-- GH-197: las facturas emitidas pasan a ser un registro en base de datos.
--
-- Hasta ahora una factura era solo un PDF en facturas-cliente/ y sus importes se recalculaban
-- desde la reserva viva. Desde esta migración:
--   - invoices guarda la factura tal como se emitió (destinatario e importes congelados).
--   - invoice_lines guarda cada línea con su tipo de IVA.
--   - invoice_vat_lines guarda base y cuota agrupadas por tipo de IVA.
-- Una factura emitida no se modifica ni se borra: se corrige con una rectificativa (segunda fase).
-- Las facturas anteriores se cargan desde sus PDF con server/invoices/migrarFacturasPdf.js.

CREATE TABLE IF NOT EXISTS casademiranda.invoices (
  invoice_id INT NOT NULL AUTO_INCREMENT,
  invoice_number VARCHAR(20) NOT NULL,
  -- Fecha que figura en la factura (hoy, la de salida de la reserva, como en el PDF)
  issue_date DATE NOT NULL,
  booking_id INT NOT NULL,
  invoice_kind ENUM('ordinaria', 'rectificativa') NOT NULL DEFAULT 'ordinaria',
  rectified_invoice_id INT NULL DEFAULT NULL,
  recipient_type ENUM('personal', 'empresa') NOT NULL DEFAULT 'personal',
  recipient_name VARCHAR(200) NOT NULL,
  recipient_surnames VARCHAR(200) NULL DEFAULT NULL,
  recipient_company VARCHAR(200) NULL DEFAULT NULL,
  recipient_nif VARCHAR(30) NULL DEFAULT NULL,
  recipient_address VARCHAR(300) NULL DEFAULT NULL,
  recipient_postal_city VARCHAR(200) NULL DEFAULT NULL,
  recipient_country VARCHAR(100) NULL DEFAULT NULL,
  recipient_email VARCHAR(200) NULL DEFAULT NULL,
  concept VARCHAR(300) NULL DEFAULT NULL,
  check_in DATE NOT NULL,
  check_out DATE NOT NULL,
  base_amount DECIMAL(10,2) NOT NULL,
  vat_amount DECIMAL(10,2) NOT NULL,
  total_amount DECIMAL(10,2) NOT NULL,
  pdf_file VARCHAR(100) NOT NULL,
  -- 'app': emitida por la aplicación; 'migrada_pdf': cargada desde un PDF anterior a GH-197
  source ENUM('app', 'migrada_pdf') NOT NULL DEFAULT 'app',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (invoice_id),
  UNIQUE INDEX uq_invoices_number (invoice_number),
  INDEX idx_invoices_booking (booking_id),
  INDEX idx_invoices_issue_date (issue_date),
  CONSTRAINT fk_invoices_booking FOREIGN KEY (booking_id) REFERENCES casademiranda.bookings (booking_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_invoices_rectified FOREIGN KEY (rectified_invoice_id) REFERENCES casademiranda.invoices (invoice_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE IF NOT EXISTS casademiranda.invoice_lines (
  invoice_line_id INT NOT NULL AUTO_INCREMENT,
  invoice_id INT NOT NULL,
  line_order INT NOT NULL,
  line_type ENUM('habitacion', 'supletoria', 'desayuno', 'extra') NOT NULL,
  description VARCHAR(200) NOT NULL,
  quantity DECIMAL(10,2) NOT NULL,
  -- Con IVA incluido; 4 decimales como booking_room.price (GH-196)
  unit_price DECIMAL(10,4) NOT NULL,
  line_total DECIMAL(10,2) NOT NULL,
  vat_rate DECIMAL(5,2) NOT NULL,
  PRIMARY KEY (invoice_line_id),
  UNIQUE INDEX uq_invoice_lines_order (invoice_id, line_order),
  CONSTRAINT fk_invoice_lines_invoice FOREIGN KEY (invoice_id) REFERENCES casademiranda.invoices (invoice_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE IF NOT EXISTS casademiranda.invoice_vat_lines (
  invoice_id INT NOT NULL,
  vat_rate DECIMAL(5,2) NOT NULL,
  base_amount DECIMAL(10,2) NOT NULL,
  vat_amount DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (invoice_id, vat_rate),
  CONSTRAINT fk_invoice_vat_lines_invoice FOREIGN KEY (invoice_id) REFERENCES casademiranda.invoices (invoice_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
