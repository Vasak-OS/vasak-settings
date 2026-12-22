/**
 * El estado de la sección «Unidades del clima»: qué unidad de temperatura y de
 * viento usa el widget de clima del escritorio (vasak-desktop#340).
 *
 * Lee al abrirse y escribe al tocar un desplegable; no vigila nada. El
 * escritorio sí reacciona en vivo: el config-manager emite `config-changed` al
 * guardar y el clima vuelve a pedir el pronóstico en la unidad nueva, así que el
 * widget se actualiza sin reiniciar.
 *
 * Relee el archivo justo antes de escribir, para no pisar lo que otra ventana
 * haya cambiado desde que se abrió la sección (el tema, un widget), y cambia
 * sólo la sección `weather`. Las dependencias entran por parámetro para poder
 * probarlo sin Tauri.
 */

import { readConfig, type VSKConfig, writeConfig } from '@vasakgroup/plugin-config-manager';
import { ref } from 'vue';
import {
	METRIC_UNITS,
	readWeatherUnits,
	type TemperatureUnit,
	type WeatherUnits,
	type WindSpeedUnit,
	writeWeatherUnits,
} from '@/utils/weather-units';

export interface WeatherUnitsDeps {
	read: () => Promise<VSKConfig | null>;
	write: (config: VSKConfig) => Promise<void>;
}

const defaultDeps: WeatherUnitsDeps = {
	read: readConfig,
	write: writeConfig,
};

export function useWeatherUnitsSettings(deps: Partial<WeatherUnitsDeps> = {}) {
	const { read, write } = { ...defaultDeps, ...deps };

	/** Antes de leer, el valor por omisión: nunca un desplegable sin elección. */
	const units = ref<WeatherUnits>({ ...METRIC_UNITS });
	const loaded = ref(false);
	const saving = ref(false);
	const error = ref('');

	async function load(): Promise<void> {
		error.value = '';
		try {
			units.value = readWeatherUnits(await read());
		} catch (err) {
			error.value = String(err);
		} finally {
			loaded.value = true;
		}
	}

	/**
	 * Cambia **sólo** la clave tocada de la sección `weather` y lo deja escrito.
	 *
	 * Parte de lo que hay en disco —relee y mezcla el cambio sobre
	 * `readWeatherUnits(config)`, no sobre lo que muestra la página—, así que no
	 * pisa la otra unidad si otra ventana la cambió desde que se abrió la sección,
	 * ni reescribe el valor de fábrica tras una lectura inicial fallida. Es el
	 * mismo criterio que el resto de los `set*` del proyecto (ver «Modo juego»).
	 * Si falla, el desplegable vuelve a donde estaba: no se muestra un valor que
	 * no se guardó.
	 */
	async function save(patch: Partial<WeatherUnits>): Promise<void> {
		const previous = units.value;
		units.value = { ...units.value, ...patch };
		saving.value = true;
		error.value = '';
		try {
			const config = await read();
			if (!config) throw new Error('no se pudo leer la configuración');
			const record = config as unknown as Record<string, unknown>;
			const merged = { ...readWeatherUnits(config), ...patch };
			writeWeatherUnits(record, merged);
			await write(config);
			units.value = merged;
		} catch (err) {
			units.value = previous;
			error.value = String(err);
		} finally {
			saving.value = false;
		}
	}

	const setTemperature = (temperature: TemperatureUnit): Promise<void> => save({ temperature });
	const setWindSpeed = (wind_speed: WindSpeedUnit): Promise<void> => save({ wind_speed });

	return { units, loaded, saving, error, load, setTemperature, setWindSpeed };
}
