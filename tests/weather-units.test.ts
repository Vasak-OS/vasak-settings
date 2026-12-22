/**
 * Las unidades del clima en `vasak.conf` (vasak-desktop#340): leer con el mismo
 * criterio tolerante que el escritorio y escribir sin pisar lo demás.
 */

import { describe, expect, test } from 'bun:test';
import { categoriasDelMenu } from '../src/composables/menu';
import {
	METRIC_UNITS,
	readWeatherUnits,
	TEMPERATURE_UNITS,
	WEATHER_SECTION,
	WIND_SPEED_UNITS,
	writeWeatherUnits,
} from '../src/utils/weather-units';

describe('leer las unidades del clima', () => {
	test('sin configuración o sin sección vale el sistema métrico', () => {
		expect(readWeatherUnits(null)).toEqual(METRIC_UNITS);
		expect(readWeatherUnits(undefined)).toEqual(METRIC_UNITS);
		expect(readWeatherUnits({})).toEqual(METRIC_UNITS);
		expect(readWeatherUnits({ weather: null })).toEqual(METRIC_UNITS);
		expect(readWeatherUnits({ weather: 'mph' })).toEqual(METRIC_UNITS);
	});

	test('respeta las unidades válidas', () => {
		expect(readWeatherUnits({ weather: { temperature: 'fahrenheit', wind_speed: 'mph' } })).toEqual(
			{
				temperature: 'fahrenheit',
				wind_speed: 'mph',
			}
		);
	});

	test('una clave ausente cae en métrico sólo en esa clave', () => {
		expect(readWeatherUnits({ weather: { temperature: 'fahrenheit' } })).toEqual({
			temperature: 'fahrenheit',
			wind_speed: 'kmh',
		});
		expect(readWeatherUnits({ weather: { wind_speed: 'mph' } })).toEqual({
			temperature: 'celsius',
			wind_speed: 'mph',
		});
	});

	test('una unidad inválida o que no es cadena cae en métrico', () => {
		expect(readWeatherUnits({ weather: { temperature: 'kelvin', wind_speed: 'knots' } })).toEqual(
			METRIC_UNITS
		);
		expect(readWeatherUnits({ weather: { temperature: 3, wind_speed: null } })).toEqual(
			METRIC_UNITS
		);
	});

	test('el vocabulario es el que entiende el escritorio', () => {
		expect([...TEMPERATURE_UNITS]).toEqual(['celsius', 'fahrenheit']);
		expect([...WIND_SPEED_UNITS]).toEqual(['kmh', 'mph']);
		expect(WEATHER_SECTION).toBe('weather');
	});
});

describe('escribir las unidades del clima', () => {
	test('deja la sección weather con lo elegido', () => {
		const config: Record<string, unknown> = {};
		writeWeatherUnits(config, { temperature: 'fahrenheit', wind_speed: 'mph' });
		expect(config.weather).toEqual({ temperature: 'fahrenheit', wind_speed: 'mph' });
	});

	test('conserva las demás secciones del archivo', () => {
		const style = { darkmode: true, radius: 8 };
		const fonts = { title: 'Inter' };
		const config: Record<string, unknown> = { style, fonts };
		writeWeatherUnits(config, { temperature: 'fahrenheit', wind_speed: 'kmh' });
		expect(config.style).toBe(style);
		expect(config.fonts).toBe(fonts);
		expect(style).toEqual({ darkmode: true, radius: 8 });
		expect(fonts).toEqual({ title: 'Inter' });
	});

	test('conserva las claves de la sección que esta versión no conoce', () => {
		const config: Record<string, unknown> = {
			weather: { temperature: 'celsius', wind_speed: 'kmh', city: 'Rosario', futura: 1 },
		};
		writeWeatherUnits(config, { temperature: 'fahrenheit', wind_speed: 'mph' });
		expect(config.weather).toEqual({
			temperature: 'fahrenheit',
			wind_speed: 'mph',
			city: 'Rosario',
			futura: 1,
		});
	});

	test('escribir y volver a leer da lo mismo', () => {
		for (const temperature of TEMPERATURE_UNITS) {
			for (const wind_speed of WIND_SPEED_UNITS) {
				const config: Record<string, unknown> = { style: {} };
				writeWeatherUnits(config, { temperature, wind_speed });
				expect(readWeatherUnits(config)).toEqual({ temperature, wind_speed });
			}
		}
	});
});

describe('la sección está cableada', () => {
	test('aparece en el menú y tiene ruta', async () => {
		const ids = categoriasDelMenu((clave) => clave).flatMap((c) => c.items.map((i) => i.id));
		expect(ids).toContain('weather-units');
		const rutas = await Bun.file(new URL('../src/routes/index.ts', import.meta.url)).text();
		expect(rutas).toContain("name: 'weather-units'");
	});

	test('tiene sus textos en los dos catálogos', async () => {
		for (const lang of ['es', 'en']) {
			const yaml = await Bun.file(
				new URL(`../src-tauri/locales/${lang}.yml`, import.meta.url)
			).text();
			expect(yaml).toMatch(/^ {4}weatherUnits: \S/m);
			const bloque = yaml.split(/^ {2}weatherUnits:\n/m)[1] ?? '';
			for (const clave of [
				'section',
				'temperature',
				'windSpeed',
				'temperatureHint',
				'windSpeedHint',
				'units',
			]) {
				expect(bloque).toMatch(new RegExp(`^ {4}${clave}:`, 'm'));
			}
		}
	});

	test('el catálogo para el lanzador lista la sección', async () => {
		const json = await Bun.file(new URL('../packaging/secciones.json', import.meta.url)).text();
		expect(json).toContain('"id": "weather-units"');
	});
});
