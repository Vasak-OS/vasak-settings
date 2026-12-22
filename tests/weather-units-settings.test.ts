/**
 * El estado de «Unidades del clima» (vasak-desktop#340). El composable recibe
 * `read`/`write` por parámetro: no hace falta doblar ningún módulo.
 */

import { describe, expect, mock, test } from 'bun:test';
import type { VSKConfig } from '@vasakgroup/plugin-config-manager';
import { useWeatherUnitsSettings } from '../src/composables/useWeatherUnitsSettings';

function config(extra: Record<string, unknown> = {}): VSKConfig {
	return { style: { darkmode: false, radius: 8 }, fonts: { title: '' }, ...extra } as VSKConfig;
}

describe('useWeatherUnitsSettings', () => {
	test('antes de leer muestra el sistema métrico', () => {
		const { units, loaded } = useWeatherUnitsSettings({ read: async () => config() });
		expect(units.value).toEqual({ temperature: 'celsius', wind_speed: 'kmh' });
		expect(loaded.value).toBe(false);
	});

	test('al abrir carga las unidades guardadas', async () => {
		const read = mock(async () =>
			config({ weather: { temperature: 'fahrenheit', wind_speed: 'mph' } })
		);
		const s = useWeatherUnitsSettings({ read, write: mock(async () => {}) });
		await s.load();
		expect(s.units.value).toEqual({ temperature: 'fahrenheit', wind_speed: 'mph' });
		expect(s.loaded.value).toBe(true);
		expect(s.error.value).toBe('');
	});

	test('cambiar la temperatura relee y escribe sin pisar las otras secciones', async () => {
		// El archivo cambió desde que se abrió la sección: la relectura lo ve.
		const fresh = config({ style: { darkmode: true, radius: 12 } });
		const read = mock(async () => fresh);
		const write = mock(async (_c: VSKConfig) => {});
		const s = useWeatherUnitsSettings({ read, write });
		await s.setTemperature('fahrenheit');
		expect(read).toHaveBeenCalledTimes(1);
		expect(write).toHaveBeenCalledTimes(1);
		const written = write.mock.calls[0][0] as unknown as Record<string, unknown>;
		expect(written.style).toEqual({ darkmode: true, radius: 12 });
		expect(written.fonts).toEqual({ title: '' });
		expect(written.weather).toEqual({ temperature: 'fahrenheit', wind_speed: 'kmh' });
		expect(s.units.value.temperature).toBe('fahrenheit');
	});

	test('cambiar el viento conserva la temperatura ya elegida', async () => {
		const write = mock(async (_c: VSKConfig) => {});
		const s = useWeatherUnitsSettings({
			read: async () => config({ weather: { temperature: 'fahrenheit', wind_speed: 'kmh', x: 1 } }),
			write,
		});
		await s.load();
		await s.setWindSpeed('mph');
		const written = write.mock.calls[0][0] as unknown as Record<string, unknown>;
		expect(written.weather).toEqual({ temperature: 'fahrenheit', wind_speed: 'mph', x: 1 });
	});

	test('si falla al escribir vuelve al valor previo y avisa', async () => {
		const s = useWeatherUnitsSettings({
			read: async () => config(),
			write: async () => {
				throw new Error('disco lleno');
			},
		});
		await s.load();
		await s.setTemperature('fahrenheit');
		expect(s.units.value.temperature).toBe('celsius');
		expect(s.error.value).toContain('disco lleno');
		expect(s.saving.value).toBe(false);
	});

	test('si no se puede leer la configuración no escribe y revierte', async () => {
		const write = mock(async (_c: VSKConfig) => {});
		const s = useWeatherUnitsSettings({ read: async () => null, write });
		await s.setWindSpeed('mph');
		expect(write).not.toHaveBeenCalled();
		expect(s.units.value.wind_speed).toBe('kmh');
		expect(s.error.value).not.toBe('');
	});

	test('cambiar una unidad no pisa la otra si otra ventana la cambió en disco', async () => {
		// La carga ve km/h; antes de guardar, otra ventana deja mph en el archivo.
		const lecturas = [
			config({ weather: { temperature: 'celsius', wind_speed: 'kmh' } }),
			config({ weather: { temperature: 'celsius', wind_speed: 'mph' } }),
		];
		const read = mock(async () => lecturas.shift() as VSKConfig);
		const write = mock(async (_c: VSKConfig) => {});
		const s = useWeatherUnitsSettings({ read, write });
		await s.load();
		await s.setTemperature('fahrenheit');
		const written = write.mock.calls[0][0] as unknown as Record<string, unknown>;
		expect(written.weather).toEqual({ temperature: 'fahrenheit', wind_speed: 'mph' });
		expect(s.units.value).toEqual({ temperature: 'fahrenheit', wind_speed: 'mph' });
	});

	test('tras una lectura inicial fallida no reescribe el valor de fábrica de la otra unidad', async () => {
		const lecturas: Array<() => Promise<VSKConfig>> = [
			async () => {
				throw new Error('sin permiso');
			},
			async () => config({ weather: { temperature: 'celsius', wind_speed: 'mph' } }),
		];
		const write = mock(async (_c: VSKConfig) => {});
		const s = useWeatherUnitsSettings({
			read: () => (lecturas.shift() as () => Promise<VSKConfig>)(),
			write,
		});
		await s.load();
		await s.setTemperature('fahrenheit');
		const written = write.mock.calls[0][0] as unknown as Record<string, unknown>;
		expect(written.weather).toEqual({ temperature: 'fahrenheit', wind_speed: 'mph' });
	});
});
