export type BillExtra = {
  descripcion: string
  precio: number
  // Tipo de IVA del extra: 10 (alojamiento, restauración) o 21
  iva?: 10 | 21
}

// Datos del formulario de factura. Las habitaciones, noches y fechas los toma el servidor de la
// reserva (bookingId), no del navegador.
export type Bill = {
  bookingId: number
  tipo: 'personal' | 'empresa'
  nombre: string
  apellidos: string
  dni: string
  email: string
  enviarACliente?: boolean
  // empresa only
  nombreEmpresa?: string
  codigoPostalCiudad?: string
  pais?: string
  // shared optional
  direccion?: string
  concepto?: string
  extras?: BillExtra[]
}

// Factura ya emitida de una reserva
export type InvoiceSummary = {
  invoiceId: number
  invoiceNumber: string
  issueDate: string
  total: number
  recipient: string
  source: 'app' | 'migrada_pdf'
  createdAt: string
}

export type CreateBillResult =
  | { ok: true; invoice: InvoiceSummary }
  | { ok: false; status: number; message: string; invoice?: InvoiceSummary }
