import { invoke } from '@tauri-apps/api/core';

/**
 * La ruta instalada del asistente: la identidad con la que `vasak-permissions`
 * acota sus recursos (`store.email`, `store.calendar`, `store.contacts`,
 * `files`). El consentimiento por dominio se concede y se revoca sobre ella.
 */
export const ASSISTANT_BINARY = '/usr/bin/vasak-assistant';

/** Cómo está la unidad systemd de usuario del asistente. */
export interface AssistantUnitState {
	installed: boolean;
	enabled: boolean;
	active: boolean;
	masked: boolean;
}

/** El modelo que el demonio está usando; `local` y `host` dicen adónde van las conversaciones. */
export interface AssistantModel {
	provider: string;
	name: string;
	local: boolean;
	host: string;
}

export interface AssistantStatus {
	backendAvailable: boolean;
	reason: string;
	model: AssistantModel;
	conversations: number;
}

export interface AssistantCapability {
	domain: string;
	available: boolean;
	reason: string;
}

/** La unidad del servicio. No toca D-Bus: sirve aunque el demonio no corra. */
export const assistantUnitState = (): Promise<AssistantUnitState> =>
	invoke<AssistantUnitState>('assistant_unit_state');

/** Habilita y arranca (o deshabilita y detiene) el servicio. */
export const setAssistantServiceEnabled = (enabled: boolean): Promise<AssistantUnitState> =>
	invoke<AssistantUnitState>('set_assistant_service_enabled', { enabled });

/** Reinicia el servicio: cierra las conversaciones abiertas. */
export const restartAssistantService = (): Promise<void> =>
	invoke<void>('restart_assistant_service');

export const assistantStatus = (): Promise<AssistantStatus> =>
	invoke<AssistantStatus>('assistant_status');

export const assistantCapabilities = (): Promise<AssistantCapability[]> =>
	invoke<AssistantCapability[]>('assistant_capabilities');

export const assistantModels = (): Promise<string[]> => invoke<string[]>('assistant_models');

/** Si hay clave guardada para esa URL; `null` si el demonio es viejo y no sabe contestar. */
export const assistantHasProviderKey = (url: string): Promise<boolean | null> =>
	invoke<boolean | null>('assistant_has_provider_key', { url });

export const setAssistantProviderKey = (url: string, key: string): Promise<void> =>
	invoke<void>('set_assistant_provider_key', { url, key });

/** El proveedor guardado por el demonio (`provider.json`), tal cual y sin secretos. */
export interface AssistantProvider {
	backend: string;
	url: string;
	model: string;
	allowRemote: boolean;
	/** Cómo se autentica: `api_key` o `oauth` (login web de Claude). */
	authMethod: string;
}

/** Guarda el proveedor; cadena vacía omite el campo. El demonio valida y puede rechazar. */
export const setAssistantProvider = (
	backend: string,
	url: string,
	model: string,
	allowRemote: boolean,
	authMethod: string
): Promise<void> =>
	invoke<void>('set_assistant_provider', { backend, url, model, allowRemote, authMethod });

/** Si hay sesión de login web (OAuth); `null` si el demonio es viejo y no sabe contestar. */
export const assistantHasProviderSession = (): Promise<boolean | null> =>
	invoke<boolean | null>('assistant_has_provider_session');

/** Lanza `ant auth login`: `ant` abre el navegador y espera a que la persona termine. */
export const assistantProviderLogin = (): Promise<void> => invoke<void>('assistant_provider_login');

/** El proveedor guardado; `null` si el demonio es viejo y no tiene `GetProvider`. */
export const getAssistantProvider = (): Promise<AssistantProvider | null> =>
	invoke<AssistantProvider | null>('get_assistant_provider');

/** El alcance fino del asistente en el demonio: qué comparte con un proveedor remoto y qué puede leer. */
export interface AssistantScope {
	shareMemory: boolean;
	shareMail: boolean;
	shareCalendar: boolean;
	shareContacts: boolean;
	shareFiles: boolean;
	/** Si los logs se envían a un proveedor remoto (`share_logs_with_remote`). */
	shareLogs: boolean;
	/** Si Lince puede leer el journal del sistema; más sensible que el de usuario. */
	logsAllowSystem: boolean;
	/** Si el estado del sistema se envía a un proveedor remoto (`share_status_with_remote`). */
	shareStatus: boolean;
	/** Si la salud del sistema (unidades fallidas y crashes) se envía a un proveedor remoto (`share_diagnostics_with_remote`). */
	shareDiagnostics: boolean;
	filesRoots: string[];
	webAllowedHosts: string[];
	/** Unidades a las que se acota la consulta de logs; vacío = journal de usuario completo. */
	logsAllowedUnits: string[];
}

/**
 * Guarda el alcance por D-Bus. `true`: el demonio lo guardó; `false`: es viejo y no
 * tiene `SetScope` (hay que caer a `vasak.conf`). Un rechazo del demonio rechaza la promesa.
 */
export const setAssistantScope = (scope: AssistantScope): Promise<boolean> =>
	invoke<boolean>('set_assistant_scope', { scope });

/** El alcance guardado; `null` si el demonio es viejo y no tiene `GetScope`. */
export const getAssistantScope = (): Promise<AssistantScope | null> =>
	invoke<AssistantScope | null>('get_assistant_scope');

/** Cómo está la memoria del asistente; `bytes` es lo que ocupa en disco. */
export interface AssistantMemoryStatus {
	enabled: boolean;
	available: boolean;
	reason: string;
	bytes: number;
}

/** El estado de la memoria; `null` si el demonio es viejo y no tiene el método. */
export const assistantMemoryStatus = (): Promise<AssistantMemoryStatus | null> =>
	invoke<AssistantMemoryStatus | null>('assistant_memory_status');

/** Enciende o apaga la memoria. Apagar no borra lo aprendido. */
export const setAssistantMemoryEnabled = (enabled: boolean): Promise<void> =>
	invoke<void>('set_assistant_memory_enabled', { enabled });

/** Borra lo aprendido. Con el llavero bloqueado falla y no toca nada. */
export const clearAssistantMemory = (): Promise<void> => invoke<void>('clear_assistant_memory');
