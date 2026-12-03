/**
 * La lista de metas de tiempo de pantalla: cargar, agregar o editar, y borrar.
 *
 * No hay método de D-Bus: la pantalla escribe la sección `goals` en
 * `vasak.conf` y `vasak-health-service` la relee en cada tick. Por eso acá sólo
 * se lee y se escribe el archivo, sin `SetEnabled` ni nada que reconciliar con
 * el servicio —más simple que `useScreenTimeSettings`—.
 *
 * Agregar y editar son la misma operación (`upsert`): no hay dos metas al mismo
 * destino, así que elegir un destino que ya tiene meta la reemplaza. Se guarda
 * siempre sobre una configuración **recién leída** —no la de la carga—, porque
 * `writeConfig` escribe el objeto tal cual, sin releer ni fusionar el archivo.
 *
 * Las dependencias entran por parámetro para poder probarlo sin Tauri, como en
 * `useGamificationSettings`. El texto del error entra ya formateado: el
 * composable no sabe de idiomas.
 */

import { readConfig, type VSKConfig, writeConfig } from '@vasakgroup/plugin-config-manager';
import { ref } from 'vue';
import { type Goal, goalKey, readGoals, writeGoals } from '@/utils/goals';

export interface GoalsDeps {
	read: () => Promise<VSKConfig | null>;
	write: (config: VSKConfig) => Promise<void>;
}

const defaultDeps: GoalsDeps = {
	read: readConfig,
	write: writeConfig,
};

/** Los textos de los errores, ya traducidos: el composable no sabe de idiomas. */
export interface GoalsMessages {
	saving: (reason: string) => string;
	loading: (reason: string) => string;
}

export function useScreenTimeGoals(messages: GoalsMessages, deps: Partial<GoalsDeps> = {}) {
	const { read, write } = { ...defaultDeps, ...deps };

	const goals = ref<Goal[]>([]);
	const busy = ref(false);
	const error = ref('');
	/**
	 * Si la carga inicial leyó el archivo de verdad.
	 *
	 * Sin esto, una carga que falla deja la lista vacía sin avisar, y un guardado
	 * posterior —que lee la config fresca y reemplaza toda la sección— borraría en
	 * silencio las metas que había en el archivo. Hasta que una carga funcione no
	 * se deja agregar, editar ni borrar. Una lista vacía de una carga que **sí**
	 * funcionó queda `ready`: se puede agregar la primera meta.
	 */
	const ready = ref(false);

	/** Deja escrita la lista sobre una configuración recién leída, y la refleja. */
	const persist = async (next: Goal[]) => {
		busy.value = true;
		error.value = '';
		const previous = goals.value;
		goals.value = next;
		try {
			const config = await read();
			if (!config) throw new Error('config');
			writeGoals(config as unknown as Record<string, unknown>, next);
			await write(config);
		} catch (err) {
			goals.value = previous;
			error.value = messages.saving(String(err));
		} finally {
			busy.value = false;
		}
	};

	/**
	 * Carga las metas del archivo. Si no se puede leer, muestra el error y deja la
	 * pantalla bloqueada (`ready` en falso) para no pisar lo que el archivo tenga.
	 */
	const load = async () => {
		try {
			goals.value = readGoals(await read());
			error.value = '';
			ready.value = true;
		} catch (err) {
			error.value = messages.loading(String(err));
		}
	};

	/** Agrega la meta nueva, reemplazando la del mismo destino y, al editar, la de la clave original. */
	const upsert = async (goal: Goal, previousKey?: string) => {
		if (!ready.value) return;
		const key = goalKey(goal);
		const rest = goals.value.filter((g) => goalKey(g) !== key && goalKey(g) !== previousKey);
		await persist([...rest, goal]);
	};

	/** Borra la meta de ese destino. */
	const remove = async (goal: Goal) => {
		if (!ready.value) return;
		const key = goalKey(goal);
		await persist(goals.value.filter((g) => goalKey(g) !== key));
	};

	return { goals, busy, error, ready, load, upsert, remove };
}
