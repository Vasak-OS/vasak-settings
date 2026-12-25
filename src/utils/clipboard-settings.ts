/**
 * La persistencia del historial del portapapeles, y su lugar en `vasak.conf`.
 *
 * El historial del portapapeles de `vasak-desktop` vive en memoria por omisión;
 * si la persona lo pide, se guarda en disco y sobrevive a los reinicios, con un
 * límite de cuántas entradas y de cuántos días conservarlas (vasak-desktop#344).
 * Esa elección vive en la sección `clipboard` del archivo de configuración, que
 * el escritorio lee por el config-manager; el valor de fábrica —efímero— está en
 * `etc/skel/.config/vasak/vasak.conf` de `vasak-desktop-settings`.
 *
 * El contrato —los nombres de las claves, los tipos, los límites— es el mismo
 * que parsea el escritorio en `vasak-desktop/src-tauri/src/clipboard/settings.rs`:
 * tocar una punta es tocar las dos. En particular `retentionCount` se acota
 * entre 1 —un tope de 0 no dejaría guardar nada no fijado— y
 * [`MAX_RETENTION_COUNT`]; `retentionDays` admite `0` (sin límite de tiempo).
 *
 * Vive aparte de la vista para poder probar el leer y el escribir sin montar
 * Vue ni Tauri, igual que el resto de `config-values.ts`.
 */

/** La sección de `vasak.conf` donde viven los ajustes del portapapeles. */
export const CLIPBOARD_SECTION = 'clipboard';

/** Efímero por omisión: sin que la persona lo pida, el portapapeles no toca el disco. */
export const DEFAULT_PERSIST = false;

/**
 * Cuántas entradas no fijadas se conservan por omisión: las mismas de la v1 en
 * memoria (vasak-desktop#217), para no cambiar el comportamiento de quien no
 * toca nada.
 */
export const DEFAULT_RETENTION_COUNT = 25;

/** Mínimo de `retentionCount`: con 0 no se guardaría ninguna entrada no fijada. */
export const MIN_RETENTION_COUNT = 1;

/**
 * Techo de `retentionCount`, el mismo que el escritorio. Cada cambio reescribe el
 * anillo entero a disco; un valor desmesurado haría cada copia O(n) de I/O. Diez
 * mil entradas son de sobra para un historial de portapapeles y acotan el costo.
 */
export const MAX_RETENTION_COUNT = 10_000;

/** Antigüedad máxima por omisión, en días. Un mes es un corte razonable; `0` la apaga. */
export const DEFAULT_RETENTION_DAYS = 30;

/** Mínimo de `retentionDays`: `0` significa «sin límite de tiempo». */
export const MIN_RETENTION_DAYS = 0;

export interface ClipboardSettings {
	/** Si el historial se guarda en disco (opt-in; por omisión no). */
	persist: boolean;
	/** Cuántas entradas no fijadas se conservan (1..[`MAX_RETENTION_COUNT`]). */
	retentionCount: number;
	/** Antigüedad máxima en días (`0` = sin límite de tiempo). */
	retentionDays: number;
}

/** Lo que vale cuando el archivo no dice nada: efímero, con los límites de fábrica. */
export const DEFAULT_CLIPBOARD_SETTINGS: ClipboardSettings = {
	persist: DEFAULT_PERSIST,
	retentionCount: DEFAULT_RETENTION_COUNT,
	retentionDays: DEFAULT_RETENTION_DAYS,
};

/**
 * El tope exclusivo de un `u64`: el escritorio lee estas claves con `as_u64`, que
 * devuelve `None` para un valor por encima de `u64::MAX` y cae a su default. Un
 * número `>= 2^64` (y `Infinity`, que no es `< 2^64`) no es un `u64`, así que acá
 * tampoco se acepta: si no, Ajustes mostraría un valor que el escritorio descarta.
 */
const U64_EXCLUSIVE_MAX = 2 ** 64;

/** Un entero en el rango de `u64`, o `undefined` si el valor no lo es (como `as_u64`). */
function asCount(value: unknown): number | undefined {
	return typeof value === 'number' &&
		Number.isInteger(value) &&
		value >= 0 &&
		value < U64_EXCLUSIVE_MAX
		? value
		: undefined;
}

/**
 * Acota la cantidad al rango que acepta el escritorio: `[MIN, MAX]`. Un valor no
 * finito (`NaN`, `Infinity`) no es acotable: cae al default, para no escribir en
 * disco algo que el escritorio descartaría al releer.
 */
export function clampRetentionCount(count: number): number {
	if (!Number.isFinite(count)) return DEFAULT_RETENTION_COUNT;
	return Math.min(Math.max(Math.trunc(count), MIN_RETENTION_COUNT), MAX_RETENTION_COUNT);
}

/**
 * Acota los días a no negativos; no hay tope de tiempo, salvo el rango de un
 * `u64`. Un valor no finito o `>= 2^64` cae al default: `retentionDays` no tiene
 * máximo en la UI, así que un número enorme (p. ej. `1e20`, finito pero fuera del
 * `u64`) puede llegar hasta acá, y escribirlo dejaría el archivo con un valor que
 * el escritorio y la propia lectura (`asCount`) descartan en silencio. A
 * diferencia de `retentionCount`, que ya queda acotado por [`MAX_RETENTION_COUNT`],
 * los días necesitan este techo para que escribir y leer coincidan.
 */
export function clampRetentionDays(days: number): number {
	if (!Number.isFinite(days) || days >= U64_EXCLUSIVE_MAX) return DEFAULT_RETENTION_DAYS;
	return Math.max(Math.trunc(days), MIN_RETENTION_DAYS);
}

/**
 * Los ajustes escritos en `vasak.conf`, con el mismo criterio tolerante que el
 * escritorio: una sección ausente, o un valor que no es del tipo esperado, valen
 * el valor de fábrica de **esa** clave. `retentionCount` se acota a `[1, MAX]` y
 * `retentionDays` a no negativo, para que Ajustes muestre lo mismo que aplicará
 * el escritorio aunque el archivo traiga un valor fuera de rango.
 */
export function readClipboardSettings(config: unknown): ClipboardSettings {
	const section =
		config && typeof config === 'object'
			? (config as Record<string, unknown>)[CLIPBOARD_SECTION]
			: undefined;
	const clipboard =
		section && typeof section === 'object' ? (section as Record<string, unknown>) : {};

	const persist = typeof clipboard.persist === 'boolean' ? clipboard.persist : DEFAULT_PERSIST;

	const rawCount = asCount(clipboard.retentionCount);
	const retentionCount =
		rawCount === undefined ? DEFAULT_RETENTION_COUNT : clampRetentionCount(rawCount);

	const rawDays = asCount(clipboard.retentionDays);
	const retentionDays =
		rawDays === undefined ? DEFAULT_RETENTION_DAYS : clampRetentionDays(rawDays);

	return { persist, retentionCount, retentionDays };
}

/**
 * Deja la sección `clipboard` con lo elegido, conservando lo demás del archivo y
 * cualquier clave de la propia sección que esta versión no conozca. Nunca
 * reescribe la sección entera: el mismo criterio que el resto de los `write*`.
 * Los números se acotan al rango válido antes de escribir.
 */
export function writeClipboardSettings(
	config: Record<string, unknown>,
	settings: ClipboardSettings
): void {
	const previous = (config[CLIPBOARD_SECTION] as Record<string, unknown> | undefined) ?? {};
	config[CLIPBOARD_SECTION] = {
		...previous,
		persist: settings.persist,
		retentionCount: clampRetentionCount(settings.retentionCount),
		retentionDays: clampRetentionDays(settings.retentionDays),
	};
}
