/**
 * Los presets de proveedor de Lince (`assistant-presets.ts`).
 *
 * Es el catálogo detrás de los botones de la pantalla «Asistente»: si una
 * dirección o un modelo de arranque están mal, el botón guarda un proveedor
 * que el demonio rechaza o que no responde.
 */

import { describe, expect, test } from 'bun:test';
import { validateModelDraft } from '../src/utils/assistant-config';
import {
	ASSISTANT_PRESETS,
	GENERIC_PRESET_ICON,
	presetForUrl,
	presetToDraft,
	selectablePresets,
} from '../src/utils/assistant-presets';

const preset = (id: string) => {
	const found = ASSISTANT_PRESETS.find((candidate) => candidate.id === id);
	if (!found) throw new Error(`no hay un preset ${id}`);
	return found;
};

const remotes = ASSISTANT_PRESETS.filter((p) => p.enabled && p.id !== 'ollama');

describe('el catálogo de presets', () => {
	test('los ids son únicos y cada preset tiene nombre', () => {
		const ids = ASSISTANT_PRESETS.map((p) => p.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const p of ASSISTANT_PRESETS) expect(p.label.trim()).not.toBe('');
	});

	test('cada preset de nube trae un modelo sugerido y una dirección https', () => {
		for (const p of remotes) {
			expect(p.model.trim()).not.toBe('');
			expect(new URL(p.url).protocol).toBe('https:');
		}
	});

	test('la dirección guardada no rompe «{base}/chat/completions» del demonio', () => {
		for (const p of remotes) {
			const url = new URL(p.url);
			expect(url.search).toBe('');
			expect(url.hash).toBe('');
			expect(url.username + url.password).toBe('');
			const endpoint = new URL(`${p.url.replace(/\/+$/, '')}/chat/completions`);
			expect(endpoint.pathname.endsWith('/chat/completions')).toBe(true);
			expect(endpoint.pathname).not.toContain('//');
		}
	});

	test('Gemini usa su capa compatible con OpenAI, NVIDIA /v1 y OpenRouter un modelo :free', () => {
		expect(preset('gemini').url).toBe('https://generativelanguage.googleapis.com/v1beta/openai/');
		expect(new URL(preset('nvidia').url).pathname).toBe('/v1');
		expect(preset('openrouter').model.endsWith(':free')).toBe(true);
		for (const id of ['gemini', 'nvidia', 'openrouter', 'groq', 'openai']) {
			expect(preset(id).backend).toBe('openai');
			expect(preset(id).auth).toBe('key');
		}
	});

	test('sólo Ollama es local y no deja salir las conversaciones; el resto sí', () => {
		expect(preset('ollama').allowRemote).toBe(false);
		expect(preset('ollama').auth).toBe('none');
		for (const p of ASSISTANT_PRESETS.filter((candidate) => candidate.id !== 'ollama')) {
			expect(p.allowRemote).toBe(true);
		}
	});

	test('Anthropic está deshabilitado y espera el inicio de sesión', () => {
		const anthropic = preset('anthropic');
		expect(anthropic.enabled).toBe(false);
		expect(anthropic.auth).toBe('oauth');
	});

	test('los que se pueden elegir son todos menos los deshabilitados', () => {
		const ids = selectablePresets().map((p) => p.id);
		expect(ids).not.toContain('anthropic');
		expect(ids).toContain('ollama');
		expect(ids).toHaveLength(ASSISTANT_PRESETS.filter((p) => p.enabled).length);
	});
});

describe('los iconos de los presets', () => {
	test('cada preset trae su tipo de icono y uno de nombre', () => {
		for (const p of ASSISTANT_PRESETS) {
			expect(['icon', 'symbol']).toContain(p.iconType);
			expect(p.icon.trim()).not.toBe('');
		}
	});

	test('Ollama, OpenAI, Gemini, NVIDIA y Anthropic usan el icono de su marca en el tema', () => {
		expect(preset('ollama').icon).toBe('ollama');
		expect(preset('openai').icon).toBe('openai');
		expect(preset('gemini').icon).toBe('gemini');
		expect(preset('nvidia').icon).toBe('nvidia');
		expect(preset('anthropic').icon).toBe('claude');
	});

	test('Groq y OpenRouter, sin icono propio en el tema, usan el genérico de servidor', () => {
		expect(GENERIC_PRESET_ICON).toBe('network-server');
		expect(preset('groq').icon).toBe(GENERIC_PRESET_ICON);
		expect(preset('openrouter').icon).toBe(GENERIC_PRESET_ICON);
	});
});

describe('presetToDraft', () => {
	test('el borrador de cada preset habilitado pasa la validación del guardado', () => {
		for (const p of ASSISTANT_PRESETS.filter((candidate) => candidate.enabled)) {
			expect(validateModelDraft(presetToDraft(p))).toEqual([]);
		}
	});

	test('copia backend, dirección y permiso remoto del preset', () => {
		expect(presetToDraft(preset('gemini'))).toEqual({
			backend: 'openai',
			url: 'https://generativelanguage.googleapis.com/v1beta/openai/',
			model: 'gemini-2.5-flash',
			remote: true,
		});
		expect(presetToDraft(preset('ollama')).remote).toBe(false);
	});

	test('el modelo elegido pisa la sugerencia y se recorta', () => {
		expect(presetToDraft(preset('groq'), '  otro-modelo ').model).toBe('otro-modelo');
		expect(presetToDraft(preset('groq')).model).toBe('llama-3.3-70b-versatile');
	});

	test('un modelo vacío elegido a propósito no vuelve a la sugerencia', () => {
		expect(presetToDraft(preset('groq'), '').model).toBe('');
	});
});

describe('presetForUrl', () => {
	test('reconoce el preset por su dirección, con o sin barra final', () => {
		expect(presetForUrl('https://api.groq.com/openai/v1')?.id).toBe('groq');
		expect(presetForUrl('https://api.groq.com/openai/v1/')?.id).toBe('groq');
		expect(presetForUrl(' https://generativelanguage.googleapis.com/v1beta/openai ')?.id).toBe(
			'gemini'
		);
		expect(presetForUrl('http://127.0.0.1:11434/')?.id).toBe('ollama');
	});

	test('una dirección que no es de ningún preset da undefined', () => {
		expect(presetForUrl('https://api.ejemplo.com/v1')).toBeUndefined();
		expect(presetForUrl('')).toBeUndefined();
	});
});
