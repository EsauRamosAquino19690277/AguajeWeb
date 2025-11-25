# Sitio de Reservas (Node.js + Express + SQLite + Bootstrap)

## Requisitos
- Node.js LTS (18+)
- Visual Studio Code (recomendado)

## Pasos de instalacion
1. **Descarga y descomprime** este proyecto.
2. Abre la carpeta en **VS Code**.
3. Copia `.env.example` a `.env` y completa:
   - `SESSION_SECRET` (cadena larga aleatoria)
   - `ADMIN_PASSWORD` (clave para el panel admin)
   - Opcional: credenciales de **Mercado Pago** y **PayPal** si las vas a usar.
4. En la terminal:
   ```bash
   npm install
   npm run seed   # Crea la base de datos con datos de ejemplo
   npm run dev    # Arranca en modo desarrollo
   # o npm start  # Produccion
   ```

## Accesos
- Sitio publico: http://localhost:3000
- Panel admin: http://localhost:3000/admin  (clave: la que pusiste en `.env`)
- Usuario final **no necesita cuenta**.

## Que incluye
- Publicaciones (con o sin enlace a actividad)
- Listado de actividades, detalle con multimedia, horarios y cupos
- Reserva sin cuenta, usando telefono como pase
- Pagos: **Deposito** (confirmacion manual), **Mercado Pago** y **PayPal** (opcionales)
- Listas imprimibles/offline por actividad y horario
- Agregar "visitas extra" desde admin
- Encuesta post-visita

## Notas
- Si no configuras MP/PayPal en `.env`, **no apareceran** en el checkout.
- Deposito: bloquea cupos por 2 horas. Si no confirmas el pago, se libera solo.
- Entrada sin internet: desde admin puedes **imprimir** o exportar listas del dia.
