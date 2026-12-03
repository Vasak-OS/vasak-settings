/**
 * Las metas de tiempo de pantalla: un tope («no pasar de») o un objetivo
 * («alcanzar») de minutos por día, sobre una aplicación o una categoría.
 *
 * El contrato con `vasak-health-service` es la sección `goals` de `vasak.conf`:
 * un arreglo de objetos, cada uno con `app` **o** `category` (si están los dos,
 * el daemon usa `app`) y `limit_minutes` **o** `target_minutes` (si están los
 * dos, gana `limit_minutes`), ambos enteros positivos. El daemon descarta las
 * entradas inválidas en silencio; esta pantalla **no** escribe inválidas, así
 * que lee y escribe con el mismo criterio. Vive aparte de la vista para poder
 * probarlo sin Tauri, como el resto de `config-values`.
 */

/** El destino de una meta: una aplicación (su `app_id`) o una categoría freedesktop. */
export type GoalTargetKind = 'app' | 'category';

/** El umbral: un tope que no hay que pasar, o un objetivo que hay que alcanzar. */
export type GoalThresholdKind = 'limit' | 'target';

/** Una meta ya normalizada: lo que la vista lista, agrega, edita y borra. */
export interface Goal {
	target: { kind: GoalTargetKind; value: string };
	threshold: { kind: GoalThresholdKind; minutes: number };
}

/** Un entero positivo de verdad: el archivo se edita a mano y un `"30"` no vale. */
function isPositiveInt(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** Una cadena con algo adentro, ya sin los espacios de los bordes. */
function trimmed(value: unknown): string {
	return typeof value === 'string' ? value.trim() : '';
}

/** El destino de una entrada cruda, prefiriendo `app` como el daemon. */
function readTarget(entry: Record<string, unknown>): Goal['target'] | null {
	const app = trimmed(entry.app);
	if (app) return { kind: 'app', value: app };
	const category = trimmed(entry.category);
	if (category) return { kind: 'category', value: category };
	return null;
}

/**
 * Un entero JSON ≥ 0, como `serde_json::Value::as_u64` del daemon: rechaza
 * negativos, decimales y cadenas. Es lo que decide qué rama de umbral se toma,
 * aparte del filtro «> 0» de más abajo.
 */
function asU64(value: unknown): number | null {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * El umbral de una entrada cruda, con la misma lógica que el daemon (`parse_goal`).
 *
 * `limit_minutes` manda cuando es un entero ≥ 0: si queda en 0 la meta se
 * descarta, **sin** caer en `target_minutes`. Sólo cuando `limit_minutes` no es
 * un entero ≥ 0 (ausente, negativo, decimal o cadena) se mira `target_minutes`.
 * Leerlo distinto activaría metas que el daemon ignora: `{ limit_minutes: 0,
 * target_minutes: 30 }` se vería como objetivo de 30 y, al guardar, se escribiría
 * como `target_minutes: 30`, que el daemon sí cuenta.
 */
function readThreshold(entry: Record<string, unknown>): Goal['threshold'] | null {
	const limit = asU64(entry.limit_minutes);
	if (limit !== null) return limit > 0 ? { kind: 'limit', minutes: limit } : null;
	const target = asU64(entry.target_minutes);
	return target !== null && target > 0 ? { kind: 'target', minutes: target } : null;
}

/** La clave que identifica a qué apunta una meta: no hay dos metas al mismo destino. */
export function goalKey(goal: Goal): string {
	return `${goal.target.kind}:${goal.target.value}`;
}

/** La sección `goals` del archivo, o un arreglo vacío si no es un arreglo. */
function goalsSection(config: unknown): unknown[] {
	const stored =
		config && typeof config === 'object' ? (config as Record<string, unknown>).goals : undefined;
	return Array.isArray(stored) ? stored : [];
}

/**
 * Las metas guardadas, leídas con el mismo criterio que el daemon.
 *
 * Cada entrada se comprueba en lugar de afirmarse —el archivo se edita a mano—:
 * las que no tienen un destino y un umbral válidos se descartan, una por una,
 * sin tirar las demás. Dos metas al mismo destino son un error del archivo: se
 * queda la primera, como hace el daemon.
 */
export function readGoals(config: unknown): Goal[] {
	const goals: Goal[] = [];
	const seen = new Set<string>();
	for (const entry of goalsSection(config)) {
		if (!entry || typeof entry !== 'object') continue;
		const record = entry as Record<string, unknown>;
		const target = readTarget(record);
		const threshold = readThreshold(record);
		if (!target || !threshold) continue;
		const goal = { target, threshold };
		const key = goalKey(goal);
		if (seen.has(key)) continue;
		seen.add(key);
		goals.push(goal);
	}
	return goals;
}

/** Una meta como la espera el daemon: `{ app|category, limit_minutes|target_minutes }`. */
function toRaw(goal: Goal): Record<string, unknown> {
	const targetKey = goal.target.kind === 'app' ? 'app' : 'category';
	const thresholdKey = goal.threshold.kind === 'limit' ? 'limit_minutes' : 'target_minutes';
	return { [targetKey]: goal.target.value, [thresholdKey]: goal.threshold.minutes };
}

/**
 * Deja la sección `goals` con la lista elegida.
 *
 * Se escribe el arreglo entero —la pantalla es dueña de la lista completa, como
 * con los anclados del panel—: el daemon lee todo el arreglo en cada tick, así
 * que no hay nada ajeno que conservar adentro de la sección. Sin metas se
 * escribe un arreglo vacío, que para el daemon es «no hagas nada», lo mismo que
 * no tener la sección.
 */
export function writeGoals(config: Record<string, unknown>, goals: Goal[]): void {
	config.goals = goals.map(toRaw);
}

/**
 * Arma una meta a partir de lo que eligió la persona, o `null` si es inválida.
 *
 * Es la validación de la interfaz: sin esto se escribirían metas que el daemon
 * descarta —destino vacío, minutos que no son un entero positivo— y la pantalla
 * mostraría una meta que no hace nada.
 */
export function makeGoal(
	targetKind: GoalTargetKind,
	targetValue: string,
	thresholdKind: GoalThresholdKind,
	minutes: number
): Goal | null {
	const value = targetValue.trim();
	if (!value) return null;
	if (!isPositiveInt(minutes)) return null;
	return { target: { kind: targetKind, value }, threshold: { kind: thresholdKind, minutes } };
}
