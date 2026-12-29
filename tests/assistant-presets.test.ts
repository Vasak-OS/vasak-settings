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
	authMethodFor,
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
// Los de clave traen un modelo de arranque; Anthropic (login web) lo elige la
// persona de la lista viva, así que su sugerencia puede ir vacía.
const withKey = remotes.filter((p) => p.auth === 'key');

describe('el catálogo de presets', () => {
	test('los ids son únicos y cada preset tiene nombre', () => {
		const ids = ASSISTANT_PRESETS.map((p) => p.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const p of ASSISTANT_PRESETS) expect(p.label.trim()).not.toBe('');
	});

	test('cada preset de nube trae una dirección https y los de clave, además, un modelo sugerido', () => {
		for (const p of remotes) expect(new URL(p.url).protocol).toBe('https:');
		for (const p of withKey) expect(p.model.trim()).not.toBe('');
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

	test('FreeAI está entre los proveedores de clave, con su dirección y su modelo de arranque', () => {
		const freeai = preset('freeai');
		expect(freeai.label).toBe('FreeAI');
		expect(freeai.url).toBe('https://www.freeai.com/api/v1');
		expect(freeai.model).toBe('auto/coding:free');
		expect(freeai.enabled).toBe(true);
		expect(freeai.backend).toBe('openai');
		expect(freeai.auth).toBe('key');
		expect(freeai.allowRemote).toBe(true);
		expect(presetForUrl('https://www.freeai.com/api/v1/')?.id).toBe('freeai');
	});

	test('OpenRouter y FreeAI se pueden elegir de la lista', () => {
		const ids = selectablePresets().map((p) => p.id);
		expect(ids).toContain('openrouter');
		expect(ids).toContain('freeai');
	});

	test('sólo Ollama es local y no deja salir las conversaciones; el resto sí', () => {
		expect(preset('ollama').allowRemote).toBe(false);
		expect(preset('ollama').auth).toBe('none');
		for (const p of ASSISTANT_PRESETS.filter((candidate) => candidate.id !== 'ollama')) {
			expect(p.allowRemote).toBe(true);
		}
	});

	test('Anthropic está habilitado y entra por el inicio de sesión, sin clave', () => {
		const anthropic = preset('anthropic');
		expect(anthropic.enabled).toBe(true);
		expect(anthropic.auth).toBe('oauth');
		expect(anthropic.backend).toBe('anthropic');
	});

	test('los que se pueden elegir son todos menos los deshabilitados e incluyen Anthropic', () => {
		const ids = selectablePresets().map((p) => p.id);
		expect(ids).toContain('anthropic');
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
		expect(preset('freeai').icon).toBe(GENERIC_PRESET_ICON);
	});
});

describe('presetToDraft', () => {
	test('el borrador de cada preset habilitado con modelo sugerido pasa la validación del guardado', () => {
		for (const p of ASSISTANT_PRESETS.filter((candidate) => candidate.enabled && candidate.model)) {
			expect(validateModelDraft(presetToDraft(p))).toEqual([]);
		}
	});

	test('el borrador de Anthropic sólo espera el modelo, que se elige de la lista viva', () => {
		expect(validateModelDraft(presetToDraft(preset('anthropic')))).toEqual([
			'views.assistant.errors.remoteModel',
		]);
		expect(validateModelDraft(presetToDraft(preset('anthropic'), 'claude-x'))).toEqual([]);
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

describe('authMethodFor', () => {
	test('Anthropic entra por login web y el resto por clave', () => {
		expect(authMethodFor('anthropic')).toBe('oauth');
		expect(authMethodFor('openai')).toBe('api_key');
		expect(authMethodFor('ollama')).toBe('api_key');
	});

	test('un backend desconocido o vacío no es oauth', () => {
		expect(authMethodFor('')).toBe('api_key');
		expect(authMethodFor('Anthropic')).toBe('api_key');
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
