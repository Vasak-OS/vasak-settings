/**
 * El estado de la sección «Portapapeles»: si el historial del portapapeles del
 * escritorio se guarda en disco y con qué retención (vasak-desktop#344).
 *
 * Lee al abrirse y escribe al tocar un control; no vigila nada. El escritorio sí
 * reacciona en vivo: el config-manager emite `config-changed` al guardar y
 * `vasak-desktop` enciende, apaga o ajusta la persistencia sin reiniciar.
 *
 * Relee el archivo justo antes de escribir, para no pisar lo que otra ventana
 * haya cambiado desde que se abrió la sección, y cambia sólo la sección
 * `clipboard`. Las dependencias entran por parámetro para poder probarlo sin
 * Tauri, igual que `useWeatherUnitsSettings`.
 */

import { readConfig, type VSKConfig, writeConfig } from '@vasakgroup/plugin-config-manager';
import { ref } from 'vue';
import {
	type ClipboardSettings,
	DEFAULT_CLIPBOARD_SETTINGS,
	readClipboardSettings,
	writeClipboardSettings,
} from '@/utils/clipboard-settings';

export interface ClipboardSettingsDeps {
	read: () => Promise<VSKConfig | null>;
	write: (config: VSKConfig) => Promise<void>;
}

const defaultDeps: ClipboardSettingsDeps = {
	read: readConfig,
	write: writeConfig,
};

export function useClipboardSettings(deps: Partial<ClipboardSettingsDeps> = {}) {
	const { read, write } = { ...defaultDeps, ...deps };

	/** Antes de leer, el valor por omisión: nunca un control sin estado. */
	const settings = ref<ClipboardSettings>({ ...DEFAULT_CLIPBOARD_SETTINGS });
	const loaded = ref(false);
	const saving = ref(false);
	const error = ref('');

	async function load(): Promise<void> {
		error.value = '';
		try {
			settings.value = readClipboardSettings(await read());
		} catch (err) {
			error.value = String(err);
		} finally {
			loaded.value = true;
		}
	}

	/**
	 * Cambia **sólo** las claves tocadas de la sección `clipboard` y lo deja
	 * escrito.
	 *
	 * Parte de lo que hay en disco —relee y mezcla el cambio sobre
	 * `readClipboardSettings(config)`, no sobre lo que muestra la página—, así que
	 * no pisa las otras claves si otra ventana las cambió desde que se abrió la
	 * sección, ni reescribe el valor de fábrica tras una lectura inicial fallida.
	 * Es el mismo criterio que el resto de los `set*` del proyecto. Si falla, el
	 * control vuelve a donde estaba: no se muestra un valor que no se guardó.
	 */
	async function save(patch: Partial<ClipboardSettings>): Promise<void> {
		const previous = settings.value;
		settings.value = { ...settings.value, ...patch };
		saving.value = true;
		error.value = '';
		try {
			const config = await read();
			if (!config) throw new Error('no se pudo leer la configuración');
			const record = config as unknown as Record<string, unknown>;
			const merged = { ...readClipboardSettings(config), ...patch };
			writeClipboardSettings(record, merged);
			await write(config);
			settings.value = readClipboardSettings(config);
		} catch (err) {
			settings.value = previous;
			error.value = String(err);
		} finally {
			saving.value = false;
		}
	}

	const setPersist = (persist: boolean): Promise<void> => save({ persist });
	const setRetentionCount = (retentionCount: number): Promise<void> => save({ retentionCount });
	const setRetentionDays = (retentionDays: number): Promise<void> => save({ retentionDays });

	return {
		settings,
		loaded,
		saving,
		error,
		load,
		setPersist,
		setRetentionCount,
		setRetentionDays,
	};
}
