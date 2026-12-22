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

export const ASSISTANT_PRESETS: readonly AssistantPreset[] = [
	{
		id: 'ollama',
		label: 'Ollama (local)',
		backend: 'ollama',
		url: 'http://127.0.0.1:11434',
		model: '',
		auth: 'none',
		allowRemote: false,
		enabled: true,
		icon: 'ollama',
		iconType: 'icon',
	},
	{
		id: 'openai',
		label: 'OpenAI',
		backend: 'openai',
		url: 'https://api.openai.com/v1',
		model: 'gpt-4o-mini',
		auth: 'key',
		allowRemote: true,
		enabled: true,
		icon: 'openai',
		iconType: 'icon',
	},
	{
		id: 'gemini',
		label: 'Google Gemini',
		backend: 'openai',
		url: 'https://generativelanguage.googleapis.com/v1beta/openai/',
		model: 'gemini-2.5-flash',
		auth: 'key',
		allowRemote: true,
		enabled: true,
		icon: 'gemini',
		iconType: 'icon',
	},
	{
		id: 'groq',
		label: 'Groq',
		backend: 'openai',
		url: 'https://api.groq.com/openai/v1',
		model: 'llama-3.3-70b-versatile',
		auth: 'key',
		allowRemote: true,
		enabled: true,
		icon: GENERIC_PRESET_ICON,
		iconType: 'icon',
	},
	{
		id: 'nvidia',
		label: 'NVIDIA NIM',
		backend: 'openai',
		url: 'https://integrate.api.nvidia.com/v1',
		model: 'meta/llama-3.1-8b-instruct',
		auth: 'key',
		allowRemote: true,
		enabled: true,
		icon: 'nvidia',
		iconType: 'icon',
	},
	{
		id: 'openrouter',
		label: 'OpenRouter',
		backend: 'openai',
		url: 'https://openrouter.ai/api/v1',
		model: 'meta-llama/llama-3.3-70b-instruct:free',
		auth: 'key',
		allowRemote: true,
		enabled: true,
		icon: GENERIC_PRESET_ICON,
		iconType: 'icon',
	},
	{
		// Depende del inicio de sesión de Anthropic (vasak-assistant#76).
		id: 'anthropic',
		label: 'Anthropic',
		backend: 'anthropic',
		url: 'https://api.anthropic.com/v1',
		model: '',
		auth: 'oauth',
		allowRemote: true,
		enabled: false,
		icon: 'claude',
		iconType: 'icon',
	},
];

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
