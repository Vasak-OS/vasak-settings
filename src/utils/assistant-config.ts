/**
 * La sección `assistant` de `vasak.conf`, que lee `vasak-assistant` al arrancar.
 *
 * El archivo se puede editar a mano, así que cada clave se comprueba por tipo
 * (como en `config-values`). Escribir conserva las claves ajenas, de la raíz y
 * de la sección: la comparten con el demonio.
 */

import { configBoolean } from '@/utils/config-values';

export const DEFAULT_ASSISTANT_NAME = 'Lince';
export const ASSISTANT_NAME_MAX = 32;

export const ASSISTANT_PROVIDERS = ['ollama', 'openai', 'anthropic'] as const;
export type AssistantBackend = (typeof ASSISTANT_PROVIDERS)[number];

/** Las URL que el demonio usa si la clave falta. */
export const DEFAULT_URLS: Record<AssistantBackend, string> = {
	ollama: 'http://127.0.0.1:11434',
	openai: 'http://127.0.0.1:8080/v1',
	anthropic: 'https://api.anthropic.com/v1',
};

export interface AssistantConfig {
	name: string;
	backend: AssistantBackend;
	url: string;
	model: string;
	allowRemote: boolean;
	/** Las carpetas que Lince puede leer (`lince_files_roots`). Vacío: ninguna. */
	filesRoots: string[];
	/** Los sitios web que Lince puede leer (`web_allowed_hosts`). Vacío: no sale a la web. */
	webAllowedHosts: string[];
}

/** Lo que el formulario del modelo edita; `remote` es «Proveedor remoto» (allow_remote). */
export interface ModelDraft {
	backend: string;
	url: string;
	model: string;
	remote: boolean;
}

export const isBackend = (value: unknown): value is AssistantBackend =>
	(ASSISTANT_PROVIDERS as readonly unknown[]).includes(value);

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** Una lista de rutas: sólo los textos no vacíos, recortados, sin repetir. */
const stringArray = (value: unknown): string[] => {
	if (!Array.isArray(value)) return [];
	const out: string[] = [];
	for (const item of value) {
		if (typeof item !== 'string') continue;
		const clean = item.trim();
		if (clean && !out.includes(clean)) out.push(clean);
	}
	return out;
};

const sectionOf = (config: unknown): Record<string, unknown> => {
	const section =
		config && typeof config === 'object'
			? (config as Record<string, unknown>).assistant
			: undefined;
	return section && typeof section === 'object' ? (section as Record<string, unknown>) : {};
};

/**
 * El nombre listo para guardar, `''` si quedó vacío (vale «Lince») o `null` si no
 * sirve: más de 32 caracteres o caracteres de control.
 */
export function normalizeAssistantName(raw: string): string | null {
	const name = raw.trim();
	if (Array.from(name).length > ASSISTANT_NAME_MAX) return null;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: justamente lo que se rechaza
	if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return null;
	return name;
}

/**
 * El host de lo que la persona pegó: sin esquema, credenciales, puerto, ruta,
 * consulta ni punto final, en minúsculas. `''` si no queda nada.
 */
export function normalizeWebHost(raw: string): string {
	const host = raw
		.trim()
		.toLowerCase()
		.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
		.split(/[/?#]/)[0]
		.replace(/^.*@/, '');
	// Un host IPv6 entre corchetes conserva los dos puntos de adentro; el puerto va
	// después del `]` (`[::1]:8080` → `[::1]`). El resto pierde el `:puerto` final.
	const stripped = host.startsWith('[')
		? host.replace(/](:\d+)?$/, ']')
		: host.replace(/:\d*$/, '');
	return stripped.replace(/\.$/, '');
}

/**
 * El mismo juego de caracteres que exige el demonio para un nombre de unidad
 * (`UNIT_PATTERN` de `logs.rs`): letra, dígito, `@`, `.`, `_` al principio, y
 * además `:` y `-` en el resto. El demonio no valida la forma al guardar la lista,
 * así que se filtra acá para no agregar basura que nunca va a coincidir.
 */
const LOG_UNIT_PATTERN = /^[A-Za-z0-9@._][A-Za-z0-9@._:\\-]*$/;

/**
 * La unidad lista para agregar al alcance de los logs: recortada, o `''` si quedó
 * vacía o no pasa el juego de caracteres de una unidad de systemd.
 */
export function normalizeLogUnit(raw: string): string {
	const unit = raw.trim();
	return LOG_UNIT_PATTERN.test(unit) ? unit : '';
}

export function readAssistantConfig(config: unknown): AssistantConfig {
	const section = sectionOf(config);
	const backend = isBackend(section.backend) ? section.backend : 'ollama';
	const name = typeof section.name === 'string' ? normalizeAssistantName(section.name) : null;
	return {
		name: name || DEFAULT_ASSISTANT_NAME,
		backend,
		url: text(section.url) || DEFAULT_URLS[backend],
		model: text(section.model),
		allowRemote: configBoolean(section.allow_remote, false),
		filesRoots: stringArray(section.lince_files_roots),
		webAllowedHosts: stringArray(section.web_allowed_hosts),
	};
}

export interface AssistantPatch {
	name?: string;
	backend?: AssistantBackend;
	url?: string;
	model?: string;
	allowRemote?: boolean;
	filesRoots?: string[];
	webAllowedHosts?: string[];
}

/**
 * Aplica `patch` sobre `config.assistant`. Lo que no viene en el parche no se toca;
 * una cadena vacía borra la clave (el demonio usa su valor por omisión).
 */
export function writeAssistantConfig(
	config: Record<string, unknown>,
	patch: AssistantPatch
): Record<string, unknown> {
	const section = { ...sectionOf(config) };
	const strings: [keyof AssistantPatch, string][] = [
		['name', 'name'],
		['backend', 'backend'],
		['url', 'url'],
		['model', 'model'],
	];
	for (const [from, key] of strings) {
		const value = patch[from];
		if (value === undefined) continue;
		const clean = String(value).trim();
		if (clean) section[key] = clean;
		else delete section[key];
	}
	if (patch.allowRemote !== undefined) section.allow_remote = patch.allowRemote;
	if (patch.filesRoots !== undefined) {
		const roots = stringArray(patch.filesRoots);
		if (roots.length) section.lince_files_roots = roots;
		else delete section.lince_files_roots;
	}
	if (patch.webAllowedHosts !== undefined) {
		const hosts = stringArray(patch.webAllowedHosts);
		if (hosts.length) section.web_allowed_hosts = hosts;
		else delete section.web_allowed_hosts;
	}
	config.assistant = section;
	return config;
}

/** `localhost` o loopback (127/8, `::1`), como `is_local` del demonio; `*.localhost` no. Una URL ilegible no es local. */
export function isLoopbackHost(url: string): boolean {
	let host: string;
	try {
		host = new URL(url).hostname.toLowerCase();
	} catch {
		return false;
	}
	if (host === 'localhost') return true;
	if (host === '[::1]') return true;
	const octets = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
	return !!octets && Number(octets[1]) === 127 && octets.slice(1).every((o) => Number(o) <= 255);
}

/** Claves i18n de lo que está mal en el borrador; vacío si se puede guardar. */
export function validateModelDraft(draft: ModelDraft): string[] {
	const errors: string[] = [];
	const key = (name: string) => `views.assistant.errors.${name}`;
	if (!isBackend(draft.backend)) errors.push(key('backend'));
	let parsed: URL | null = null;
	try {
		parsed = new URL(draft.url.trim());
	} catch {
		parsed = null;
	}
	if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
		errors.push(key('url'));
		return errors;
	}
	if (parsed.username || parsed.password) errors.push(key('urlUser'));
	const loopback = isLoopbackHost(parsed.href);
	if (draft.remote && !loopback) {
		if (parsed.protocol !== 'https:') errors.push(key('remoteHttps'));
		if (!draft.model.trim()) errors.push(key('remoteModel'));
	}
	if (!draft.remote && !loopback) errors.push(key('localHost'));
	return errors;
}

/** La URL del borrador tal como quedaría guardada (sin espacios; vacía vale la de omisión). */
export function normalizedDraftUrl(draft: ModelDraft): string {
	const fallback = isBackend(draft.backend) ? DEFAULT_URLS[draft.backend] : '';
	return draft.url.trim() || fallback;
}

/**
 * La clave se asocia a `config.url` (la guardada): sólo se puede guardar con el
 * servicio encendido y si el borrador de la URL no se apartó de la guardada.
 */
export function canSaveKey(
	unit: { active: boolean } | null | undefined,
	config: AssistantConfig,
	draft: ModelDraft
): boolean {
	return !!unit?.active && normalizedDraftUrl(draft) === config.url;
}
