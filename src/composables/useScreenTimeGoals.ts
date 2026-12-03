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

export function useScreenTimeGoals(
	errorSaving: (reason: string) => string,
	deps: Partial<GoalsDeps> = {}
) {
	const { read, write } = { ...defaultDeps, ...deps };

	const goals = ref<Goal[]>([]);
	const busy = ref(false);
	const error = ref('');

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
			error.value = errorSaving(String(err));
		} finally {
			busy.value = false;
		}
	};

	/** Carga las metas del archivo. Sin archivo legible, queda la lista vacía. */
	const load = async () => {
		try {
			goals.value = readGoals(await read());
		} catch {
			// Sin configuración, no hay metas que mostrar.
		}
	};

	/** Agrega la meta, o reemplaza la que ya apuntaba a ese destino. */
	const upsert = async (goal: Goal) => {
		const key = goalKey(goal);
		const rest = goals.value.filter((g) => goalKey(g) !== key);
		await persist([...rest, goal]);
	};

	/** Borra la meta de ese destino. */
	const remove = async (goal: Goal) => {
		const key = goalKey(goal);
		await persist(goals.value.filter((g) => goalKey(g) !== key));
	};

	return { goals, busy, error, load, upsert, remove };
}
