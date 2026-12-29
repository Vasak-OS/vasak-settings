/**
 * La pantalla «Asistente»: servicio, nombre, modelo, clave y estado del demonio.
 *
 * Las dependencias entran por parámetro para probarlo sin Tauri (como
 * `useScreenTimeSettings`) y los textos llegan ya traducidos. No se consulta
 * D-Bus (estado, capacidades, modelos, clave) si la unidad no está activa.
 * La clave del proveedor sólo vive en `keyDraft` hasta que se envía: se vacía
 * apenas termina el intento y no se escribe en ningún registro.
 */

import { open } from '@tauri-apps/plugin-dialog';
import { readConfig, type VSKConfig, writeConfig } from '@vasakgroup/plugin-config-manager';
import { computed, type Ref, ref } from 'vue';
import {
	ASSISTANT_BINARY,
	type AssistantCapability,
	type AssistantMemoryStatus,
	type AssistantProvider,
	type AssistantScope,
	type AssistantStatus,
	type AssistantUnitState,
	assistantCapabilities,
	assistantHasProviderKey,
	assistantHasProviderSession,
	assistantMemoryStatus,
	assistantModels,
	assistantProviderLogin,
	assistantStatus,
	assistantUnitState,
	clearAssistantMemory,
	getAssistantProvider,
	getAssistantScope,
	restartAssistantService,
	setAssistantMemoryEnabled,
	setAssistantProvider,
	setAssistantProviderKey,
	setAssistantScope,
	setAssistantServiceEnabled,
} from '@/services/assistant.service';
import { type Decision, listPermissions, setPermission } from '@/services/permissions.service';
import {
	type AssistantConfig,
	DEFAULT_URLS,
	isBackend,
	isLoopbackHost,
	canSaveKey as keyAllowed,
	type ModelDraft,
	normalizeAssistantName,
	normalizeLogUnit,
	normalizeWebHost,
	readAssistantConfig,
	validateModelDraft,
	writeAssistantConfig,
} from '@/utils/assistant-config';
import { type AssistantPreset, authMethodFor, presetToDraft } from '@/utils/assistant-presets';
import { CONSENT_RESOURCE } from '@/utils/assistant-state';

export interface AssistantDeps {
	read: () => Promise<VSKConfig | null>;
	write: (config: VSKConfig) => Promise<void>;
	unitState: () => Promise<AssistantUnitState>;
	setEnabled: (enabled: boolean) => Promise<AssistantUnitState>;
	restart: () => Promise<void>;
	status: () => Promise<AssistantStatus>;
	capabilities: () => Promise<AssistantCapability[]>;
	models: () => Promise<string[]>;
	hasKey: (url: string) => Promise<boolean | null>;
	setKey: (url: string, key: string) => Promise<void>;
	/** Guarda el proveedor en `provider.json` por D-Bus; el demonio valida y puede rechazar. */
	setProvider: (
		backend: string,
		url: string,
		model: string,
		allowRemote: boolean,
		authMethod: string
	) => Promise<void>;
	/** Si hay sesión de login web; `null` si el demonio es viejo y no tiene `HasProviderSession`. */
	hasSession: () => Promise<boolean | null>;
	/** Lanza el login web (`ant auth login`); vuelve cuando la persona terminó, o rechaza con el motivo. */
	providerLogin: () => Promise<void>;
	/** El proveedor guardado; `null` si el demonio es viejo y no tiene `GetProvider`. */
	getProvider: () => Promise<AssistantProvider | null>;
	/** El alcance guardado en el demonio; `null` si es viejo y no tiene `GetScope`. */
	getScope: () => Promise<AssistantScope | null>;
	/** Guarda el alcance por D-Bus; `false` si el demonio es viejo (no tiene `SetScope`). */
	setScope: (scope: AssistantScope) => Promise<boolean>;
	memoryStatus: () => Promise<AssistantMemoryStatus | null>;
	setMemoryEnabled: (enabled: boolean) => Promise<void>;
	clearMemory: () => Promise<void>;
	/** Las decisiones de `vasak-permissions` del asistente, por recurso. */
	decisions: () => Promise<Record<string, Decision>>;
	/** Concede o revoca un recurso del asistente; pasa por polkit y puede rechazarse. */
	setConsent: (resource: string, allowed: boolean) => Promise<void>;
	/** Abre el selector de carpetas; `null` si la persona lo cancela. */
	pickFolder: () => Promise<string | null>;
}

/** El selector de carpetas de Tauri, una sola carpeta. */
const pickFolderDialog = async (): Promise<string | null> => {
	const picked = await open({ directory: true, multiple: false });
	return typeof picked === 'string' ? picked : null;
};

const defaultDeps: AssistantDeps = {
	read: readConfig,
	write: writeConfig,
	unitState: assistantUnitState,
	setEnabled: setAssistantServiceEnabled,
	restart: restartAssistantService,
	status: assistantStatus,
	capabilities: assistantCapabilities,
	models: assistantModels,
	hasKey: assistantHasProviderKey,
	setKey: setAssistantProviderKey,
	setProvider: setAssistantProvider,
	hasSession: assistantHasProviderSession,
	providerLogin: assistantProviderLogin,
	getProvider: getAssistantProvider,
	getScope: getAssistantScope,
	setScope: setAssistantScope,
	memoryStatus: assistantMemoryStatus,
	setMemoryEnabled: setAssistantMemoryEnabled,
	clearMemory: clearAssistantMemory,
	decisions: async () => {
		const entry = (await listPermissions()).find(
			(e) => e.application.binary_path === ASSISTANT_BINARY
		);
		return entry?.decisions ?? {};
	},
	setConsent: (resource, allowed) => setPermission(ASSISTANT_BINARY, resource, allowed),
	pickFolder: pickFolderDialog,
};

/** Los textos de los mensajes, ya traducidos. */
export interface AssistantMessages {
	saved: () => string;
	errorSaving: (reason: string) => string;
	errorService: (reason: string) => string;
	invalidName: () => string;
	emptyKey: () => string;
	errorMemory: (reason: string) => string;
	errorConsent: (reason: string) => string;
	errorConsentRead: (reason: string) => string;
	/** Se agrega al error cuando la clave ya quedó en el llavero y el proveedor no se pudo guardar. */
	keyKept?: () => string;
	/** Mensaje de un login web que falló; sin él se usa `errorSaving`. */
	errorLogin?: (reason: string) => string;
	/** Un demonio viejo no puede guardar qué se comparte con el proveedor remoto; sin él se usa `errorSaving`. */
	errorScopeUnsupported?: () => string;
}

/** Lo que se comparte con el proveedor remoto: los ocho `share_*` del alcance. */
export type SharingKey =
	| 'shareMemory'
	| 'shareMail'
	| 'shareCalendar'
	| 'shareContacts'
	| 'shareFiles'
	| 'shareLogs'
	| 'shareStatus'
	| 'shareDiagnostics';
export type Sharing = Record<SharingKey, boolean>;

const NO_SHARING: Sharing = {
	shareMemory: false,
	shareMail: false,
	shareCalendar: false,
	shareContacts: false,
	shareFiles: false,
	shareLogs: false,
	shareStatus: false,
	shareDiagnostics: false,
};

export interface AssistantSettings {
	unit: Ref<AssistantUnitState | null>;
	status: Ref<AssistantStatus | null>;
	capabilities: Ref<AssistantCapability[] | null>;
	/** Las decisiones de consentimiento del asistente, por recurso de `vasak-permissions`. */
	consent: Ref<Record<string, Decision>>;
	/** Si ya hubo una lectura buena del consentimiento; hasta entonces es desconocido. */
	consentLoaded: Ref<boolean>;
	/** Por qué no se pudo leer el consentimiento; vacío si se pudo. */
	consentError: Ref<string>;
	/** Los modelos que ofrece el proveedor; `null` si no se pudo pedir (la vista cae a texto). */
	models: Ref<string[] | null>;
	/** `null`: el demonio es viejo y no tiene memoria; `undefined`: no se preguntó. */
	memoryStatus: Ref<AssistantMemoryStatus | null | undefined>;
	/** Por qué no se pudo leer el estado de la memoria (la llamada se rechazó); vacío si se pudo. */
	memoryError: Ref<string>;
	/** La confirmación de borrar la memoria está abierta. */
	confirmingClear: Ref<boolean>;
	/** `true`/`false`: hay o no clave; `null`: el demonio es viejo y no sabe contestar; `undefined`: no se preguntó. */
	hasKey: Ref<boolean | null | undefined>;
	/** Sesión de login web: `true`/`false`; `null`: demonio viejo o sin `ant`; `undefined`: no se preguntó. */
	hasSession: Ref<boolean | null | undefined>;
	/** El login web está en curso (el navegador está abierto esperando a la persona). */
	loggingIn: Ref<boolean>;
	config: Ref<AssistantConfig>;
	nameDraft: Ref<string>;
	draft: Ref<ModelDraft>;
	keyDraft: Ref<string>;
	/** Lo que se escribe en el campo de «Sitios que puede leer». */
	webHostDraft: Ref<string>;
	/** Lo que se escribe en el campo de «Unidades» de los logs. */
	logUnitDraft: Ref<string>;
	/** Claves i18n de lo que está mal en el borrador del modelo. */
	modelErrors: Ref<string[]>;
	busy: Ref<boolean>;
	error: Ref<string>;
	successMessage: Ref<string>;
	refresh: () => Promise<void>;
	toggleService: (enabled: boolean) => Promise<void>;
	/** Concede o revoca el dominio en `vasak-permissions`; no hace nada si no es tocable. */
	toggleConsent: (domain: string, allowed: boolean) => Promise<void>;
	saveName: () => Promise<void>;
	saveModel: () => Promise<void>;
	/** El proveedor guardado en el demonio; `null` si es viejo, `undefined` si no se leyó. */
	provider: Ref<AssistantProvider | null | undefined>;
	/** Claves i18n de lo que está mal en el proveedor guardado (config rechazada); vacío si está bien. */
	providerErrors: Ref<string[]>;
	/** El modelo que se eligió de la lista viva, todavía sin guardar. */
	modelChoice: Ref<string>;
	/** Hay que elegir un modelo de la lista real antes de dar por bueno el proveedor de nube. */
	modelPending: Ref<boolean>;
	/** Se guardó un proveedor y el servicio sigue con el anterior hasta reiniciarlo. */
	restartPending: Ref<boolean>;
	/** El diálogo de confirmación del reinicio está abierto. */
	confirmingRestart: Ref<boolean>;
	/** Aplica un preset: clave (si pide), proveedor, y después pide confirmar el reinicio. */
	selectPreset: (preset: AssistantPreset, key?: string) => Promise<void>;
	/** Lanza el login web de Claude y refresca el estado de la sesión; el error se muestra, no rompe. */
	loginProvider: () => Promise<void>;
	/** Guarda el modelo elegido de la lista viva del proveedor guardado. */
	selectModel: () => Promise<void>;
	askRestart: () => void;
	cancelRestart: () => void;
	/** Reinicia el servicio, tras la confirmación. */
	confirmRestart: () => Promise<void>;
	saveKey: () => Promise<void>;
	/** Abre el selector y agrega la carpeta al alcance de Lince (si no estaba). */
	addFilesRoot: () => Promise<void>;
	/** Saca una carpeta del alcance de Lince. */
	removeFilesRoot: (path: string) => Promise<void>;
	/** Agrega el host de `webHostDraft` (normalizado) al alcance web de Lince. */
	addWebHost: (host?: string) => Promise<void>;
	/** Saca un host del alcance web de Lince. */
	removeWebHost: (host: string) => Promise<void>;
	/** Si Lince puede leer el journal del sistema (`logs_allow_system`); apagado por omisión. */
	logsAllowSystem: Ref<boolean>;
	/** Cambia `logs_allow_system` y guarda el alcance. */
	saveLogsAllowSystem: (value: boolean) => Promise<void>;
	/** Las unidades a las que se acota la consulta de logs; vacío = journal de usuario completo. */
	logsAllowedUnits: Ref<string[]>;
	/** Agrega la unidad de `logUnitDraft` (normalizada) al alcance de los logs. */
	addLogUnit: (unit?: string) => Promise<void>;
	/** Saca una unidad del alcance de los logs. */
	removeLogUnit: (unit: string) => Promise<void>;
	/** Lo que se comparte con el proveedor remoto, como lo guarda el demonio (todo apagado si no se leyó). */
	sharing: Ref<Sharing>;
	/** `null`: el demonio es viejo y no guarda el alcance; `undefined`: no se leyó. */
	scope: Ref<AssistantScope | null | undefined>;
	/** Cambia un dato compartido con el proveedor remoto y guarda el alcance. */
	saveSharing: (key: SharingKey, value: boolean) => Promise<void>;
	toggleMemory: (enabled: boolean) => Promise<void>;
	/** Enciende la memoria; si el servicio está apagado, lo enciende antes y espera a que esté listo. */
	enableMemory: () => Promise<void>;
	/** Pide confirmación; no borra. */
	clearMemory: () => void;
	cancelClear: () => void;
	/** Borra de verdad, tras la confirmación. */
	confirmClear: () => Promise<void>;
}

const SAVED_MS = 3000;
/** Cuánto se espera a que el servicio recién encendido conteste: 10 intentos de medio segundo. */
const SERVICE_READY_TRIES = 10;
const SERVICE_READY_DELAY_MS = 500;

const isCloud = (draft: ModelDraft): boolean => draft.remote && !isLoopbackHost(draft.url);

const draftOf = (config: AssistantConfig): ModelDraft => ({
	backend: config.backend,
	url: config.url,
	model: config.model,
	remote: config.allowRemote,
});

export function useAssistantSettings(
	messages: AssistantMessages,
	deps: AssistantDeps = defaultDeps
): AssistantSettings {
	const unit = ref<AssistantUnitState | null>(null);
	const status = ref<AssistantStatus | null>(null);
	const capabilities = ref<AssistantCapability[] | null>(null);
	const consent = ref<Record<string, Decision>>({});
	// Hasta la primera lectura buena el consentimiento es desconocido, no «negado»:
	// mostrarlo apagado y tocable dejaría revocar algo que en realidad está concedido.
	const consentLoaded = ref(false);
	// Error propio de la lectura del consentimiento, como `memoryError`: no pisa el
	// error general (p. ej. el del servicio) ni se disfraza de él.
	const consentError = ref('');
	const models = ref<string[] | null>(null);
	const hasKey = ref<boolean | null | undefined>(undefined);
	const hasSession = ref<boolean | null | undefined>(undefined);
	const loggingIn = ref(false);
	const provider = ref<AssistantProvider | null | undefined>(undefined);
	const providerErrors = ref<string[]>([]);
	const modelChoice = ref('');
	// `forced`: se aplicó un preset de nube y todavía no se eligió de la lista;
	// `derived`: lo guardado es de nube y su modelo falta o no está en la lista viva.
	const forcedPending = ref(false);
	const derivedPending = ref(false);
	const modelPending = computed(() => forcedPending.value || derivedPending.value);
	const restartPending = ref(false);
	const confirmingRestart = ref(false);
	const memoryStatus = ref<AssistantMemoryStatus | null | undefined>(undefined);
	const memoryError = ref('');
	const confirmingClear = ref(false);
	const scope = ref<AssistantScope | null | undefined>(undefined);
	const sharing = ref<Sharing>({ ...NO_SHARING });
	// El alcance de los logs no está en `vasak.conf` (un demonio viejo no tiene la
	// habilidad): vive sólo acá, leído del demonio por `GetScope`.
	const logsAllowSystem = ref(false);
	const logsAllowedUnits = ref<string[]>([]);
	const config = ref<AssistantConfig>(readAssistantConfig(null));
	const nameDraft = ref(config.value.name);
	const draft = ref<ModelDraft>(draftOf(config.value));
	const keyDraft = ref('');
	const webHostDraft = ref('');
	const logUnitDraft = ref('');
	const modelErrors = ref<string[]>([]);
	const busy = ref(false);
	const error = ref('');
	const successMessage = ref('');

	const succeed = () => {
		successMessage.value = messages.saved();
		setTimeout(() => {
			successMessage.value = '';
		}, SAVED_MS);
	};

	const loadConfig = async () => {
		try {
			const fresh = readAssistantConfig(await deps.read());
			// Con el alcance leído del demonio, carpetas y sitios son los suyos: lo que dice
			// `vasak.conf` es viejo y pisarlo haría que el próximo `SetScope` mande listas
			// desactualizadas (perdería carpetas o reabriría accesos ya quitados).
			config.value = scope.value
				? {
						...fresh,
						filesRoots: config.value.filesRoots,
						webAllowedHosts: config.value.webAllowedHosts,
					}
				: fresh;
			nameDraft.value = config.value.name;
			draft.value = draftOf(config.value);
		} catch {
			// Sin archivo legible quedan los valores de fábrica.
		}
	};

	// El proveedor vive en `provider.json` del demonio, no en `vasak.conf`: se lee
	// por D-Bus, tal cual está (incluso rechazado) y pisa lo que `loadConfig` dejó.
	const loadProvider = async () => {
		try {
			provider.value = await Promise.resolve().then(() => deps.getProvider());
		} catch {
			provider.value = undefined;
		}
		const stored = provider.value;
		if (!stored) {
			// Sin lectura válida `vasak.conf` no es la selección real (el demonio la ignora):
			// que nada dependiente (clave, modelo) apunte a una URL obsoleta.
			config.value = {
				...config.value,
				backend: 'ollama',
				url: DEFAULT_URLS.ollama,
				model: '',
				allowRemote: false,
			};
			draft.value = draftOf(config.value);
			modelChoice.value = '';
			return;
		}
		const draftFromStore: ModelDraft = {
			backend: stored.backend,
			url: stored.url,
			model: stored.model,
			remote: stored.allowRemote,
		};
		providerErrors.value = stored.backend || stored.url ? validateModelDraft(draftFromStore) : [];
		const backend = isBackend(stored.backend) ? stored.backend : 'ollama';
		config.value = {
			...config.value,
			backend,
			url: stored.url.trim() || DEFAULT_URLS[backend],
			model: stored.model.trim(),
			allowRemote: stored.allowRemote,
		};
		draft.value = { ...draftFromStore, backend: stored.backend || backend, url: config.value.url };
		modelChoice.value = config.value.model;
	};

	// El alcance fino vive en `provider.json` del demonio (la carpeta que una app
	// confinada no escribe): se lee por D-Bus y pisa lo que `loadConfig` leyó de
	// `vasak.conf`. Con un demonio viejo (`null`) quedan las listas de `vasak.conf`.
	const loadScope = async () => {
		try {
			scope.value = await Promise.resolve().then(() => deps.getScope());
		} catch {
			scope.value = undefined;
		}
		const stored = scope.value;
		if (!stored) {
			sharing.value = { ...NO_SHARING };
			logsAllowSystem.value = false;
			logsAllowedUnits.value = [];
			return;
		}
		sharing.value = {
			shareMemory: stored.shareMemory,
			shareMail: stored.shareMail,
			shareCalendar: stored.shareCalendar,
			shareContacts: stored.shareContacts,
			shareFiles: stored.shareFiles,
			shareLogs: stored.shareLogs,
			shareStatus: stored.shareStatus,
			shareDiagnostics: stored.shareDiagnostics,
		};
		logsAllowSystem.value = stored.logsAllowSystem;
		logsAllowedUnits.value = [...stored.logsAllowedUnits];
		config.value = {
			...config.value,
			filesRoots: [...stored.filesRoots],
			webAllowedHosts: [...stored.webAllowedHosts],
		};
	};

	const updateModelPending = () => {
		// Con un cambio sin aplicar la lista viva es la del proveedor anterior.
		if (restartPending.value) return;
		const stored = draftOf(config.value);
		derivedPending.value =
			isCloud(stored) &&
			(!stored.model || (models.value !== null && !models.value.includes(stored.model)));
	};

	const loadDaemon = async () => {
		status.value = null;
		capabilities.value = null;
		models.value = null;
		hasKey.value = undefined;
		hasSession.value = undefined;
		memoryStatus.value = undefined;
		memoryError.value = '';
		provider.value = undefined;
		scope.value = undefined;
		providerErrors.value = [];
		derivedPending.value = false;
		if (!unit.value?.active) return;
		await loadProvider();
		await loadScope();
		const url = config.value.url;
		const [st, caps, list, key, sess, mem] = await Promise.allSettled([
			deps.status(),
			deps.capabilities(),
			deps.models(),
			deps.hasKey(url),
			Promise.resolve().then(() => deps.hasSession()),
			Promise.resolve().then(() => deps.memoryStatus()),
		]);
		if (st.status === 'fulfilled') status.value = st.value;
		if (caps.status === 'fulfilled') capabilities.value = caps.value;
		if (list.status === 'fulfilled') models.value = list.value;
		updateModelPending();
		if (key.status === 'fulfilled') hasKey.value = key.value;
		// Si no se pudo preguntar es «no disponible» (`null`), nunca «sin sesión».
		hasSession.value = sess.status === 'fulfilled' ? sess.value : null;
		// `null` es un demonio viejo; un rechazo es otra cosa y no se disfraza de eso.
		if (mem.status === 'fulfilled') memoryStatus.value = mem.value;
		else memoryError.value = String(mem.reason);
	};

	// El consentimiento vive en `vasak-permissions` (bus del sistema), no en el
	// demonio: se puede leer y cambiar aunque el servicio esté apagado.
	//
	// `loadConsent` corre desde el montaje, desde `refresh` y desde el recargo al
	// final de `toggleConsent`, sin orden entre sí. Se numera cada lectura y sólo
	// se aplica la última: una lectura vieja que termina después no pisa a una
	// nueva. Un fallo no borra lo último bueno; sólo avisa.
	let consentRequest = 0;
	const loadConsent = async () => {
		const seq = ++consentRequest;
		try {
			const decisions = await deps.decisions();
			if (seq !== consentRequest) return;
			consent.value = decisions;
			consentLoaded.value = true;
			consentError.value = '';
		} catch (err) {
			// Fallo de lectura, no de cambio: su propio mensaje, no «no se pudo cambiar».
			if (seq === consentRequest) consentError.value = messages.errorConsentRead(String(err));
		}
	};

	const refresh = async () => {
		await loadConfig();
		try {
			unit.value = await deps.unitState();
		} catch (err) {
			unit.value = null;
			error.value = messages.errorService(String(err));
		}
		await Promise.all([loadConsent(), loadDaemon()]);
	};

	/** Corre una acción con el aviso de ocupado y el error ya traducido. */
	const run = async (fail: (reason: string) => string, action: () => Promise<void>) => {
		busy.value = true;
		error.value = '';
		successMessage.value = '';
		try {
			await action();
		} catch (err) {
			error.value = fail(String(err));
		} finally {
			busy.value = false;
		}
	};

	const toggleService = (enabled: boolean) =>
		run(messages.errorService, async () => {
			unit.value = await deps.setEnabled(enabled);
			await loadDaemon();
		});

	const toggleConsent = (domain: string, allowed: boolean) => {
		const resource = CONSENT_RESOURCE[domain as keyof typeof CONSENT_RESOURCE];
		if (!resource) return Promise.resolve();
		return run(messages.errorConsent, async () => {
			await deps.setConsent(resource, allowed);
			await loadConsent();
			// La disponibilidad del dominio depende del permiso: que el demonio la recalcule.
			if (unit.value?.active) {
				try {
					capabilities.value = await deps.capabilities();
				} catch {
					// Deja la última lectura; el consentimiento ya quedó bien.
				}
			}
		});
	};

	const persist = async (patch: Parameters<typeof writeAssistantConfig>[1]) => {
		const current = await deps.read();
		if (!current) throw new Error('config');
		writeAssistantConfig(current as unknown as Record<string, unknown>, patch);
		await deps.write(current);
	};

	const saveName = async () => {
		const name = normalizeAssistantName(nameDraft.value);
		if (name === null) {
			error.value = messages.invalidName();
			return;
		}
		await run(messages.errorSaving, async () => {
			await persist({ name });
			await loadConfig();
			succeed();
		});
	};

	// El demonio lee `provider.json` al arrancar: cambiar de proveedor cierra las
	// conversaciones abiertas, así que el reinicio lo confirma la persona.
	const askRestart = () => {
		if (unit.value?.active) confirmingRestart.value = true;
	};
	const cancelRestart = () => {
		confirmingRestart.value = false;
	};
	const confirmRestart = async () => {
		if (busy.value || !confirmingRestart.value) return;
		confirmingRestart.value = false;
		await run(messages.errorService, async () => {
			if (unit.value?.active) await deps.restart();
			restartPending.value = false;
			await refresh();
			succeed();
		});
	};

	/**
	 * El método que ya tenía el proveedor guardado si el backend no cambia: el login web
	 * es adicional y re-guardar (otro modelo, el borrador avanzado) no pisa la clave de API.
	 */
	const keptAuthMethod = (target: ModelDraft): string => {
		const stored = provider.value;
		return stored?.authMethod && stored.backend === target.backend
			? stored.authMethod
			: authMethodFor(target.backend);
	};

	/** Guarda el borrador por D-Bus y, si el servicio corre, pide confirmar el reinicio. */
	const applyProvider = async (target: ModelDraft, authMethod?: string) => {
		await deps.setProvider(
			target.backend,
			target.url.trim(),
			target.model.trim(),
			target.remote,
			authMethod ?? keptAuthMethod(target)
		);
		if (unit.value?.active) restartPending.value = true;
		await refresh();
		askRestart();
	};

	const saveModel = async () => {
		modelErrors.value = validateModelDraft(draft.value);
		if (modelErrors.value.length) return;
		await run(messages.errorSaving, async () => {
			await applyProvider(draft.value);
			forcedPending.value = isCloud(draft.value);
		});
	};

	/** Lanza el login web y, al terminar, vuelve a preguntar si hay sesión. */
	const doLogin = async () => {
		loggingIn.value = true;
		try {
			await deps.providerLogin();
		} catch (err) {
			error.value = (messages.errorLogin ?? messages.errorSaving)(String(err));
			return;
		} finally {
			loggingIn.value = false;
		}
		hasSession.value = await Promise.resolve()
			.then(() => deps.hasSession())
			.catch(() => null);
		// La lista viva de modelos se pidió antes del login (vacía o con error).
		models.value = await deps.models().catch(() => models.value);
		updateModelPending();
	};

	const loginProvider = async () => {
		if (!unit.value?.active || provider.value === null || busy.value || loggingIn.value) return;
		await run((reason) => reason, doLogin);
	};

	const selectPreset = async (preset: AssistantPreset, key = '') => {
		// Con un demonio viejo no hay dónde guardar el proveedor: ni siquiera se guarda la clave.
		if (!preset.enabled || !unit.value?.active || provider.value === null) return;
		const clean = key.trim();
		const target = presetToDraft(preset);
		await run(messages.errorSaving, async () => {
			if (preset.auth === 'key') {
				// Sin clave nueva vale la ya guardada para esa dirección.
				const stored = clean ? true : await deps.hasKey(preset.url).catch(() => null);
				if (!stored) {
					error.value = messages.emptyKey();
					return;
				}
			}
			if (clean) {
				try {
					await deps.setKey(preset.url, clean);
				} finally {
					keyDraft.value = '';
				}
			}
			try {
				await applyProvider(target, preset.auth === 'oauth' ? 'oauth' : 'api_key');
			} catch (err) {
				// La clave ya está en el llavero: que la persona sepa que no hace falta repetirla.
				const note = clean && messages.keyKept ? ` ${messages.keyKept()}` : '';
				error.value = messages.errorSaving(`${String(err)}${note}`);
				return;
			}
			// La sugerencia del catálogo no basta en la nube: falta elegir de la lista viva.
			forcedPending.value = isCloud(target);
			// Login web: sin clave; el proveedor ya quedó guardado con `oauth` y ahora
			// se abre el navegador. Si falla, el error se ve y «Iniciar sesión» reintenta.
			// Con un demonio viejo (`hasSession` null) el login no aplica: se muestra «no disponible».
			if (preset.auth === 'oauth' && hasSession.value !== null) await doLogin();
		});
	};

	const selectModel = async () => {
		const model = modelChoice.value.trim();
		const stored = draftOf(config.value);
		if (!provider.value || !model || !isCloud(stored)) return;
		// Sólo vale lo que el proveedor ofrece; sin lista (no se pudo pedir) se acepta el texto.
		if (models.value && !models.value.includes(model)) return;
		await run(messages.errorSaving, async () => {
			await applyProvider({ ...stored, model });
			forcedPending.value = false;
		});
	};

	const saveKey = async () => {
		// Con la unidad inactiva o la URL sin guardar la clave iría a otro lado: no sale.
		// Sin una lectura válida del proveedor la URL de `config` no es la real.
		if (!provider.value || !keyAllowed(unit.value, config.value, draft.value)) return;
		const key = keyDraft.value.trim();
		if (!key) {
			error.value = messages.emptyKey();
			return;
		}
		await run(messages.errorSaving, async () => {
			try {
				await deps.setKey(config.value.url, key);
			} finally {
				keyDraft.value = '';
			}
			hasKey.value = await deps.hasKey(config.value.url).catch(() => hasKey.value);
			succeed();
		});
	};

	/** El alcance completo con el cambio aplicado; lo que no viene sale de lo leído. */
	const nextScope = (patch: Partial<AssistantScope>): AssistantScope => ({
		...sharing.value,
		logsAllowSystem: logsAllowSystem.value,
		filesRoots: [...config.value.filesRoots],
		webAllowedHosts: [...config.value.webAllowedHosts],
		logsAllowedUnits: [...logsAllowedUnits.value],
		...patch,
	});

	// El alcance se guarda por D-Bus (`SetScope`): una app confinada no puede
	// torcerlo. Sólo con un demonio viejo (`setScope` da `false`) se escriben las
	// carpetas y los sitios en `vasak.conf`, como antes; lo que se comparte con el
	// proveedor remoto no existe ahí, así que se avisa que no está disponible.
	// Carpetas, sitios y datos compartidos se leen al arrancar: tras guardar se
	// reinicia el demonio, que arrastra al puente por `PartOf=`.
	const saveScope = (patch: Partial<AssistantScope>) =>
		run(messages.errorSaving, async () => {
			const next = nextScope(patch);
			if (!(await deps.setScope(next))) {
				const touchesSharing = (Object.keys(patch) as (keyof AssistantScope)[]).some(
					(key) => key !== 'filesRoots' && key !== 'webAllowedHosts'
				);
				if (touchesSharing) {
					throw new Error(messages.errorScopeUnsupported?.() ?? 'unsupported');
				}
				await persist({ filesRoots: next.filesRoots, webAllowedHosts: next.webAllowedHosts });
			}
			try {
				if (unit.value?.active) await deps.restart();
			} catch (err) {
				// El alcance ya quedó guardado; que `config` no quede atrás o la próxima
				// edición restauraría lo recién sacado.
				await loadConfig();
				await loadScope();
				throw err;
			}
			await refresh();
			succeed();
		});

	const saveFilesRoots = (roots: string[]) => saveScope({ filesRoots: roots });

	const saveSharing = (key: SharingKey, value: boolean) => {
		if (busy.value || scope.value === undefined) return Promise.resolve();
		return saveScope({ [key]: value });
	};

	const addFilesRoot = async () => {
		let dir: string | null;
		try {
			dir = await deps.pickFolder();
		} catch (err) {
			error.value = messages.errorSaving(String(err));
			return;
		}
		if (!dir || config.value.filesRoots.includes(dir)) return;
		await saveFilesRoots([...config.value.filesRoots, dir]);
	};

	const removeFilesRoot = (path: string) =>
		saveFilesRoots(config.value.filesRoots.filter((root) => root !== path));

	const saveWebHosts = (hosts: string[]) => saveScope({ webAllowedHosts: hosts });

	const addWebHost = async (raw = webHostDraft.value) => {
		const host = normalizeWebHost(raw);
		if (!host || config.value.webAllowedHosts.includes(host)) return;
		await saveWebHosts([...config.value.webAllowedHosts, host]);
		webHostDraft.value = '';
	};

	const removeWebHost = (host: string) =>
		saveWebHosts(config.value.webAllowedHosts.filter((h) => h !== host));

	// El alcance de los logs sólo existe en el demonio nuevo (`scope.json`), no en
	// `vasak.conf`: por eso se gatea con `scope.value` leído (no con un demonio
	// viejo) y, si `setScope` fallara por viejo, `saveScope` avisa que no está.
	const saveLogsAllowSystem = (value: boolean) => {
		if (busy.value || !scope.value) return Promise.resolve();
		return saveScope({ logsAllowSystem: value });
	};

	const saveLogUnits = (units: string[]) => saveScope({ logsAllowedUnits: units });

	const addLogUnit = async (raw = logUnitDraft.value) => {
		const unit = normalizeLogUnit(raw);
		if (!unit || logsAllowedUnits.value.includes(unit)) return;
		await saveLogUnits([...logsAllowedUnits.value, unit]);
		logUnitDraft.value = '';
	};

	const removeLogUnit = (unit: string) =>
		saveLogUnits(logsAllowedUnits.value.filter((u) => u !== unit));

	const refreshMemory = async () => {
		try {
			memoryStatus.value = await deps.memoryStatus();
			memoryError.value = '';
		} catch (err) {
			// Sin pisar `error`: puede ser el de la operación que acaba de fallar.
			memoryStatus.value = undefined;
			memoryError.value = String(err);
		}
	};

	const toggleMemory = async (enabled: boolean) => {
		if (busy.value) return;
		await run(messages.errorMemory, async () => {
			try {
				await deps.setMemoryEnabled(enabled);
			} finally {
				await refreshMemory();
			}
		});
	};

	/**
	 * Una sola acción: con el servicio apagado lo enciende, espera a que el demonio
	 * conteste el estado de la memoria y recién ahí la habilita. `busy` queda
	 * puesto todo el tiempo. Si el servicio no llega a estar listo, no habilita nada.
	 */
	const enableMemory = async () => {
		if (busy.value) return;
		if (unit.value?.active && memoryStatus.value) return toggleMemory(true);
		await run(messages.errorMemory, async () => {
			if (!unit.value?.active) {
				unit.value = await deps.setEnabled(true);
				await loadDaemon();
			}
			for (let i = 0; i < SERVICE_READY_TRIES && !(unit.value?.active && memoryStatus.value); i++) {
				await new Promise((resolve) => setTimeout(resolve, SERVICE_READY_DELAY_MS));
				unit.value = await deps.unitState();
				await loadDaemon();
			}
			if (!(unit.value?.active && memoryStatus.value)) throw new Error(messages.errorService(''));
			try {
				await deps.setMemoryEnabled(true);
			} finally {
				await refreshMemory();
			}
		});
	};

	const clearMemory = () => {
		confirmingClear.value = true;
	};
	const cancelClear = () => {
		confirmingClear.value = false;
	};
	const confirmClear = async () => {
		if (busy.value || !confirmingClear.value) return;
		confirmingClear.value = false;
		await run(messages.errorMemory, async () => {
			try {
				await deps.clearMemory();
			} finally {
				await refreshMemory();
			}
		});
	};

	return {
		unit,
		status,
		capabilities,
		consent,
		consentLoaded,
		consentError,
		models,
		hasKey,
		hasSession,
		loggingIn,
		provider,
		providerErrors,
		modelChoice,
		modelPending,
		restartPending,
		confirmingRestart,
		selectPreset,
		loginProvider,
		selectModel,
		askRestart,
		cancelRestart,
		confirmRestart,
		memoryStatus,
		memoryError,
		sharing,
		scope,
		saveSharing,
		confirmingClear,
		config,
		nameDraft,
		draft,
		keyDraft,
		webHostDraft,
		logUnitDraft,
		logsAllowSystem,
		logsAllowedUnits,
		modelErrors,
		busy,
		error,
		successMessage,
		refresh,
		toggleService,
		toggleConsent,
		saveName,
		saveModel,
		saveKey,
		addFilesRoot,
		removeFilesRoot,
		addWebHost,
		removeWebHost,
		saveLogsAllowSystem,
		addLogUnit,
		removeLogUnit,
		toggleMemory,
		enableMemory,
		clearMemory,
		cancelClear,
		confirmClear,
	};
}
