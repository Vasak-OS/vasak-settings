/**
 * El nombre accesible de un desplegable: la etiqueta del campo y la opción
 * elegida, para que el lector de pantalla anuncie las dos.
 *
 * El botón de `SelectField` toma su nombre accesible del contenido —la opción
 * elegida— salvo que se le ponga `aria-label`, que lo tapa. Un `aria-label` con
 * sólo la etiqueta (o un `<label for>` que la asocie) nombra el campo pero borra
 * el valor del nombre: el lector anuncia «Idioma del sistema» sin decir cuál.
 * Por eso el `aria-label` lleva las dos cosas, «Idioma del sistema: Español».
 *
 * Sin opción elegida (o sin etiqueta) devuelve lo que haya, sin el `: `.
 */
export function selectAccessibleName(
	label: string,
	options: ReadonlyArray<{ label: string; value: string }>,
	value: string
): string {
	const selected = options.find((option) => option.value === value)?.label;
	return selected ? `${label}: ${selected}` : label;
}
