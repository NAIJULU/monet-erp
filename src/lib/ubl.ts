// El lector de facturas electrónicas vive con las funciones del servidor
// (supabase/functions/_compartido/ubl.ts) para que haya una sola fuente: lo usa
// también la que recibe facturas por correo. Aquí se reexporta.
export * from '../../supabase/functions/_compartido/ubl.ts'
