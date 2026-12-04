import PDFDocument from 'pdfkit';

// PDFKit wraps at word boundaries even with lineBreak:false, so truncate manually.
// At fontSize 12 Times-Roman: ~6px/char. 450px column ≈ 75 chars, 165px ≈ 27 chars.
const trunc = (str, max) => str && str.length > max ? str.slice(0, max - 1) + '…' : (str ?? '');

const euros = (n) => Number(n).toFixed(2);

// Genera el PDF de una factura (GH-197). No calcula nada: pinta las líneas y el total que recibe,
// que salen del registro de la factura (invoices/invoices.js, documentoPdf).
//
// documento = {
//   numero, fecha, fechaCheckIn, fechaCheckOut,       fechas ya formateadas (d/m/aaaa)
//   tipo: 'personal' | 'empresa', concepto,
//   cliente: { nombre, apellidos, dni, direccion, nombreEmpresa, codigoPostalCiudad, pais },
//   lineas: [{ descripcion, cantidad, precio, total }],
//   total, tiposIva: [10] o [10, 21],
// }
export function buildPDF(documento) {
    const cliente = documento.cliente;
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument();
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);

        // Header bar
        doc.lineCap('butt').moveTo(0, 0).lineTo(700, 0).lineWidth(10).fillAndStroke('green');

        doc.font('Times-Roman').fontSize(24).fillColor('green').text('Casa de Miranda', 75, 50);
        doc.font('Times-Bold').fontSize(12).fillColor('#154360').text('Número Factura: ' + documento.numero, 375, 62);
        doc.fontSize(10).fillColor('grey').text('Lugar Ézaro', 75, 80);
        doc.fontSize(10).fillColor('grey').text('15297, A Coruña', 75, 91);
        doc.fontSize(10).fillColor('grey').text('(+34) 659134018', 75, 102);

        doc.font('Times-Bold').fontSize(20).fillColor('#154360').text('Reserva', 75, 150);
        doc.font('Times-Roman').fontSize(12).fillColor('green').text('Fecha: ' + documento.fecha, 75, 176);

        const col = { lineBreak: false, ellipsis: true };
        const clientName = cliente.nombre + ' ' + (cliente.apellidos ?? '');
        let nextY;

        if (documento.tipo === 'empresa') {
            // Bloque datos fiscales empresa
            let ey = 205;
            doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Cliente:', 75, ey);
            ey += 15;
            if (cliente.nombreEmpresa) {
                doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(cliente.nombreEmpresa, 60), 75, ey);
                ey += 15;
            }
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(clientName, 60), 75, ey);
            ey += 15;
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text('NIF: ' + trunc(cliente.dni ?? '', 20), 75, ey);
            ey += 15;
            if (cliente.direccion) {
                doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(cliente.direccion, 60), 75, ey);
                ey += 15;
            }
            if (cliente.codigoPostalCiudad) {
                doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(cliente.codigoPostalCiudad, 60), 75, ey);
                ey += 15;
            }
            if (cliente.pais) {
                doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(cliente.pais, 40), 75, ey);
                ey += 15;
            }
            // Dates — mismo estilo que layout personal
            doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Check-in:', 350, 205, { ...col, width: 90 });
            doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Check-out:', 450, 205, { ...col, width: 75 });
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text(documento.fechaCheckIn, 350, 219, { ...col, width: 90 });
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text(documento.fechaCheckOut, 450, 219, { ...col, width: 75 });
            nextY = ey + 5;
        } else {
            // Layout personal: 4 columnas
            doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Nombre cliente:', 75, 210, { ...col, width: 165 });
            doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Dni:', 250, 210, { ...col, width: 90 });
            doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Check-in:', 350, 210, { ...col, width: 90 });
            doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Check-out:', 450, 210, { ...col, width: 75 });
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(clientName, 27), 75, 224, { ...col, width: 165 });
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(cliente.dni ?? '—', 14), 250, 224, { ...col, width: 90 });
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text(documento.fechaCheckIn, 350, 224, { ...col, width: 90 });
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text(documento.fechaCheckOut, 450, 224, { ...col, width: 75 });
            nextY = 238;
            if (cliente.direccion) {
                doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Dirección:', 75, nextY);
                doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(cliente.direccion, 70), 75, nextY + 14);
                nextY += 30;
            }
        }

        // Concepto (optional, ambos tipos)
        if (documento.concepto) {
            doc.font('Times-Bold').fontSize(12).fillColor('#1B2631').text('Concepto:', 75, nextY);
            doc.font('Times-Roman').fontSize(12).fillColor('grey').text(trunc(documento.concepto, 70), 75, nextY + 14);
            nextY += 30;
        }

        const tableStartY = Math.max(nextY + 6, 275);
        doc.lineCap('butt').moveTo(75, tableStartY).lineTo(525, tableStartY).lineWidth(1).fillAndStroke('grey');

        const colLabelY = tableStartY + 15;
        doc.font('Times-Bold').fontSize(12).fillColor('#154360').text('Descripción', 75, colLabelY);
        doc.font('Times-Bold').fontSize(12).fillColor('#154360').text('Cantidad', 300, colLabelY);
        doc.font('Times-Bold').fontSize(12).fillColor('#154360').text('Precio unitario', 370, colLabelY);
        doc.font('Times-Bold').fontSize(12).fillColor('#154360').text('Precio total', 465, colLabelY);

        const rowsStartY = colLabelY + 20;
        let index = rowsStartY;
        let color = '#E5E8E8';

        for (const linea of documento.lineas) {
            doc.lineCap('butt').moveTo(75, index).lineTo(525, index).lineWidth(15).fillOpacity(0.8).fillAndStroke(color);
            doc.font('Times-Roman').fontSize(10).fillColor('#1B2631').text(trunc(linea.descripcion, 45), 76, index - 4);

            const cantidad = String(Number(linea.cantidad));
            doc.font('Times-Roman').fontSize(10).fillColor('#1B2631').text(cantidad, 345 - cantidad.length * 5, index - 4);

            const precio = euros(linea.precio);
            doc.font('Times-Roman').fontSize(10).fillColor('#1B2631').text(precio + ' €', 440 - precio.length * 5, index - 4);

            const total = euros(linea.total);
            doc.font('Times-Roman').fontSize(10).fillColor('#1B2631').text(total + ' €', 520 - total.length * 5, index - 4);

            color = color === '#E5E8E8' ? 'white' : '#E5E8E8';
            index += 15;
        }

        // Fill rows to footer
        const fillTarget = Math.max(index, rowsStartY + 135);
        while (index < fillTarget) {
            doc.lineCap('butt').moveTo(75, index).lineTo(525, index).lineWidth(15).fillOpacity(0.8).fillAndStroke(color);
            color = color === '#E5E8E8' ? 'white' : '#E5E8E8';
            index += 15;
        }

        doc.lineCap('butt').moveTo(75, index).lineTo(525, index).lineWidth(15).fillOpacity(0.8).fillAndStroke(color);
        doc.font('Times-Roman').fontSize(10).fillColor('#1B2631').text('El precio incluye', 76, index - 4);
        // Los tipos de IVA de la factura: «10% IVA €» como siempre, o «10% y 21% IVA €» si hay extras al 21 %
        const tiposIva = (documento.tiposIva?.length ? documento.tiposIva : [10]).map(t => `${Number(t)}%`).join(' y ') + ' IVA €';
        doc.font('Times-Roman').fontSize(10).fillColor('#1B2631').text(tiposIva, 525 - tiposIva.length * 5, index - 4);
        doc.lineCap('butt').moveTo(75, index + 6).lineTo(525, index + 6).lineWidth(1).fillAndStroke('grey');

        const summaryY = index + 15;
        const totalAmount = euros(documento.total);
        doc.font('Times-Roman').fontSize(10).fillColor('#154360').text('Subtotal', 440, summaryY);
        doc.font('Times-Bold').fontSize(10).fillColor('#1B2631').text(totalAmount + ' €', 520 - totalAmount.length * 5, summaryY);
        doc.font('Times-Roman').fontSize(10).fillColor('#154360').text('Ajustes', 440, summaryY + 10);
        doc.font('Times-Roman').fontSize(10).fillColor('#1B2631').text('0.00 €', 500, summaryY + 10);
        doc.font('Times-Bold').fontSize(20).fillColor('green').text(totalAmount + ' €', 515 - totalAmount.length * 10, summaryY + 25);

        doc.end();
    });
}
