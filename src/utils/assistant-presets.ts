/**
 * Los presets de proveedor de Lince: un botón por servicio, con su dirección y
 * un modelo de arranque.
 *
 * Puro (sin Vue ni Tauri) para poder probarlo. El modelo del catálogo es sólo
 * la sugerencia inicial: para la nube la vista obliga a elegir de la lista viva
 * del proveedor (`Models`). Las URL se guardan tal cual, con su barra final o su
 * sufijo (`:free`): el demonio arma `{base}/chat/completions` a partir de ellas.
 */

import type { AssistantBackend, ModelDraft } from '@/utils/assistant-config';

/** Cómo se autentica el proveedor: con clave, sin nada (local) o con inicio de sesión. */
export type PresetAuth = 'key' | 'none' | 'oauth';

export interface AssistantPreset {
	id: string;
	label: string;
	backend: AssistantBackend;
	url: string;
	/** Modelo de arranque; vacío si no hay una sugerencia razonable. */
	model: string;
	auth: PresetAuth;
	/** Si las conversaciones salen del equipo (`allow_remote`). */
	allowRemote: boolean;
	/** `false`: se muestra como «próximamente» y no se puede elegir. */
	enabled: boolean;
	/** Nombre del icono en el tema del sistema (`iconType`); la vista cae a uno genérico. */
	icon: string;
	iconType: 'icon' | 'symbol';
}

/** El icono genérico de «proveedor» cuando el tema no tiene el del preset. */
export const GENERIC_PRESET_ICON = 'network-server';

/** Lo que cada preset declara; el resto sale de {@link preset}. */
type PresetSpec = Pick<AssistantPreset, 'id' | 'label' | 'url' | 'model' | 'icon'> &
	Partial<AssistantPreset>;

/** Los valores de un proveedor de nube compatible con OpenAI y con clave. */
const preset = (spec: PresetSpec): AssistantPreset => ({
	backend: 'openai',
	auth: 'key',
	allowRemote: true,
	enabled: true,
	iconType: 'icon',
	...spec,
});

export const ASSISTANT_PRESETS: readonly AssistantPreset[] = [
	preset({
		id: 'ollama',
		label: 'Ollama (local)',
		backend: 'ollama',
		url: 'http://127.0.0.1:11434',
		model: '',
		auth: 'none',
		allowRemote: false,
		icon: 'ollama',
	}),
	preset({
		id: 'openai',
		label: 'OpenAI',
		url: 'https://api.openai.com/v1',
		model: 'gpt-4o-mini',
		icon: 'openai',
	}),
	preset({
		id: 'gemini',
		label: 'Google Gemini',
		url: 'https://generativelanguage.googleapis.com/v1beta/openai/',
		model: 'gemini-2.5-flash',
		icon: 'gemini',
	}),
	preset({
		id: 'groq',
		label: 'Groq',
		url: 'https://api.groq.com/openai/v1',
		model: 'llama-3.3-70b-versatile',
		icon: GENERIC_PRESET_ICON,
	}),
	preset({
		id: 'nvidia',
		label: 'NVIDIA NIM',
		url: 'https://integrate.api.nvidia.com/v1',
		model: 'meta/llama-3.1-8b-instruct',
		icon: 'nvidia',
	}),
	preset({
		id: 'openrouter',
		label: 'OpenRouter',
		url: 'https://openrouter.ai/api/v1',
		model: 'meta-llama/llama-3.3-70b-instruct:free',
		icon: GENERIC_PRESET_ICON,
	}),
	preset({
		id: 'freeai',
		label: 'FreeAI',
		url: 'https://www.freeai.com/api/v1',
		model: 'auto/coding:free',
		icon: GENERIC_PRESET_ICON,
	}),
	// Entra con el login web de Claude (`ant auth login`), sin clave.
	preset({
		id: 'anthropic',
		label: 'Anthropic',
		backend: 'anthropic',
		url: 'https://api.anthropic.com/v1',
		model: '',
		auth: 'oauth',
		icon: 'claude',
	}),
];

/** El método de autenticación que se guarda para un backend: Anthropic entra por login web. */
export const authMethodFor = (backend: string): 'api_key' | 'oauth' =>
	backend === 'anthropic' ? 'oauth' : 'api_key';

/** El borrador de guardado de un preset; `model` pisa la sugerencia si ya se eligió uno. */
export function presetToDraft(preset: AssistantPreset, model?: string): ModelDraft {
	return {
		backend: preset.backend,
		url: preset.url,
		model: (model ?? preset.model).trim(),
		remote: preset.allowRemote,
	};
}

/** Los presets que se pueden elegir hoy. */
export const selectablePresets = (): AssistantPreset[] =>
	ASSISTANT_PRESETS.filter((preset) => preset.enabled);

/** El preset cuya dirección es la guardada (sin barras finales de diferencia), si hay uno. */
export function presetForUrl(url: string): AssistantPreset | undefined {
	const same = (a: string, b: string) =>
		a.trim().replace(/\/+$/, '') === b.trim().replace(/\/+$/, '');
	return ASSISTANT_PRESETS.find((preset) => same(preset.url, url));
}
