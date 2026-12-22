/**
 * Las unidades del clima del escritorio, y su lugar en `vasak.conf`.
 *
 * El widget de clima de `vasak-desktop` muestra la temperatura (°C/°F) y el
 * viento (km/h / mph) en la unidad que se elija acá (vasak-desktop#340). La
 * elección vive en la sección `weather` del archivo de configuración, que el
 * escritorio lee por el config-manager; el valor de fábrica —métrico— está en
 * `etc/skel/.config/vasak/vasak.conf` de `vasak-desktop-settings`.
 *
 * El vocabulario —`celsius`/`fahrenheit`, `kmh`/`mph`— es el mismo que lee el
 * escritorio y el que entiende Open-Meteo, para que las tres puntas digan lo
 * mismo. El contrato se repite en `vasak-desktop/src/tools/weather-units.ts`:
 * tocar una punta es tocar las dos.
 *
 * Vive aparte de la vista para poder probar el leer y el escribir sin montar
 * Vue ni Tauri, igual que el resto de `config-values.ts`.
 */

/** La sección de `vasak.conf` donde viven las unidades del clima. */
export const WEATHER_SECTION = 'weather';

/** La unidad de temperatura: Celsius o Fahrenheit. */
export const TEMPERATURE_UNITS = ['celsius', 'fahrenheit'] as const;

export type TemperatureUnit = (typeof TEMPERATURE_UNITS)[number];

/** La unidad de viento: kilómetros por hora o millas por hora. */
export const WIND_SPEED_UNITS = ['kmh', 'mph'] as const;

export type WindSpeedUnit = (typeof WIND_SPEED_UNITS)[number];

export interface WeatherUnits {
	temperature: TemperatureUnit;
	wind_speed: WindSpeedUnit;
}

/** Lo que vale cuando el archivo no dice nada: el sistema métrico. */
export const METRIC_UNITS: WeatherUnits = { temperature: 'celsius', wind_speed: 'kmh' };

/**
 * Las unidades escritas en `vasak.conf`, con el mismo criterio tolerante que el
 * escritorio: una sección ausente, un valor que no es una cadena o una unidad
 * desconocida valen el valor de fábrica de **esa** clave. Así la aplicación de
 * Ajustes muestra lo que la persona eligió y cae en métrico sólo donde falta.
 */
export function readWeatherUnits(config: unknown): WeatherUnits {
	const section =
		config && typeof config === 'object'
			? (config as Record<string, unknown>)[WEATHER_SECTION]
			: undefined;
	const weather =
		section && typeof section === 'object' ? (section as Record<string, unknown>) : {};
	return {
		temperature: TEMPERATURE_UNITS.includes(weather.temperature as TemperatureUnit)
			? (weather.temperature as TemperatureUnit)
			: METRIC_UNITS.temperature,
		wind_speed: WIND_SPEED_UNITS.includes(weather.wind_speed as WindSpeedUnit)
			? (weather.wind_speed as WindSpeedUnit)
			: METRIC_UNITS.wind_speed,
	};
}

/**
 * Deja la sección `weather` con lo elegido, conservando lo demás del archivo y
 * cualquier clave de la propia sección que esta versión no conozca. Nunca
 * reescribe la sección entera: el mismo criterio que el resto de los `write*`.
 */
export function writeWeatherUnits(config: Record<string, unknown>, units: WeatherUnits): void {
	const previous = (config[WEATHER_SECTION] as Record<string, unknown> | undefined) ?? {};
	config[WEATHER_SECTION] = {
		...previous,
		temperature: units.temperature,
		wind_speed: units.wind_speed,
	};
}
