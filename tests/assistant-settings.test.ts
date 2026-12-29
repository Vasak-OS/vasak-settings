/**
 * `useAssistantSettings`: la lógica de la pantalla «Asistente».
 *
 * Las dependencias entran por parámetro (como en `screen-time-settings.test.ts`):
 * dobles que anotan lo que reciben, sin Tauri.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { VSKConfig } from '@vasakgroup/plugin-config-manager';
import {
	type AssistantDeps,
	type AssistantMessages,
	useAssistantSettings,
} from '../src/composables/useAssistantSettings';
import type {
	AssistantMemoryStatus,
	AssistantProvider,
	AssistantScope,
	AssistantStatus,
	AssistantUnitState,
} from '../src/services/assistant.service';
import { ASSISTANT_PRESETS } from '../src/utils/assistant-presets';

const MESSAGES: AssistantMessages = {
	saved: () => 'guardado',
	errorSaving: (reason) => `no se guardó: ${reason}`,
	errorService: (reason) => `servicio: ${reason}`,
	keyKept: () => 'la clave quedó guardada',
	invalidName: () => 'nombre inválido',
	emptyKey: () => 'falta la clave',
	errorMemory: (reason) => `memoria: ${reason}`,
	errorConsent: (reason) => `consentimiento: ${reason}`,
	errorConsentRead: (reason) => `lectura: ${reason}`,
};

const ACTIVE: AssistantUnitState = { installed: true, enabled: true, active: true, masked: false };
const INACTIVE: AssistantUnitState = { ...ACTIVE, active: false, enabled: false };

const STATUS: AssistantStatus = {
	backendAvailable: true,
	reason: '',
	model: { provider: 'ollama', name: 'llama3', local: true, host: '127.0.0.1' },
	conversations: 1,
};

const MEMORY: AssistantMemoryStatus = { enabled: false, available: true, reason: '', bytes: 4096 };

interface Fake {
	deps: AssistantDeps;
	/** Todo lo llamado, en orden, con sus argumentos. */
	log: string[];
	/** El `authMethod` de cada `setProvider`, en orden. */
	authMethods: string[];
	/** Las consultas de sesión (`hasSession`), aparte de `log` para no tocar sus igualdades. */
	sessionCalls: string[];
	file: () => Record<string, unknown>;
	/** Lo que guardó el demonio por `setScope` (el alcance fino), tal cual. */
	scope: () => AssistantScope;
	/** Cada alcance recibido por `setScope`, en orden. */
	scopeCalls: AssistantScope[];
}

/** Un demonio viejo: no tiene `GetScope` ni `SetScope` (devuelve `UnknownMethod`). */
const OLD_DAEMON: Partial<AssistantDeps> = {
	getScope: async () => null,
	setScope: async () => false,
};

function fake(
	initial: Record<string, unknown>,
	unit: AssistantUnitState,
	overrides: Partial<AssistantDeps> = {}
): Fake {
	let file = initial;
	let memory = MEMORY;
	// El demonio guarda su propio proveedor: arranca con lo que diga el archivo
	// (como si `provider.json` lo espejara) y `setProvider` lo cambia.
	const section = (initial.assistant ?? {}) as Record<string, unknown>;
	let provider: AssistantProvider = {
		backend: typeof section.backend === 'string' ? section.backend : 'ollama',
		url: typeof section.url === 'string' ? section.url : 'http://127.0.0.1:11434',
		model: typeof section.model === 'string' ? section.model : '',
		allowRemote: section.allow_remote === true,
		authMethod: 'api_key',
	};
	// El demonio guarda su propio alcance: arranca con lo que diga el archivo.
	let scope: AssistantScope = {
		shareMemory: false,
		shareMail: false,
		shareCalendar: false,
		shareContacts: false,
		shareFiles: false,
		shareLogs: false,
		logsAllowSystem: false,
		shareStatus: false,
		shareDiagnostics: false,
		logsAllowedUnits: [],
		filesRoots: Array.isArray(section.lince_files_roots)
			? (section.lince_files_roots as string[])
			: [],
		webAllowedHosts: Array.isArray(section.web_allowed_hosts)
			? (section.web_allowed_hosts as string[])
			: [],
	};
	const scopeCalls: AssistantScope[] = [];
	const log: string[] = [];
	const authMethods: string[] = [];
	const sessionCalls: string[] = [];
	const deps: AssistantDeps = {
		read: async () => {
			log.push('read');
			return structuredClone(file) as unknown as VSKConfig;
		},
		write: async (config) => {
			log.push('write');
			file = structuredClone(config) as unknown as Record<string, unknown>;
		},
		unitState: async () => {
			log.push('unitState');
			return unit;
		},
		setEnabled: async (enabled) => {
			log.push(`setEnabled:${enabled}`);
			unit = { ...unit, enabled, active: enabled };
			return unit;
		},
		restart: async () => {
			log.push('restart');
		},
		status: async () => {
			log.push('status');
			return STATUS;
		},
		capabilities: async () => {
			log.push('capabilities');
			return [{ domain: 'web', available: true, reason: '' }];
		},
		models: async () => {
			log.push('models');
			return ['llama3'];
		},
		hasKey: async (url) => {
			log.push(`hasKey:${url}`);
			return false;
		},
		setKey: async (url) => {
			log.push(`setKey:${url}`);
		},
		setProvider: async (backend, url, model, allowRemote, authMethod) => {
			log.push(`setProvider:${backend}|${url}|${model}|${allowRemote}`);
			authMethods.push(authMethod);
			provider = { backend, url, model, allowRemote, authMethod };
		},
		hasSession: async () => {
			sessionCalls.push('hasSession');
			return false;
		},
		providerLogin: async () => {
			log.push('providerLogin');
		},
		// Por omisión es un demonio al día; el viejo se prueba con `getProvider: null`.
		getProvider: async () => {
			log.push('getProvider');
			return provider;
		},
		getScope: async () => {
			log.push('getScope');
			return structuredClone(scope);
		},
		setScope: async (next) => {
			log.push('setScope');
			scopeCalls.push(structuredClone(next));
			scope = structuredClone(next);
			return true;
		},
		memoryStatus: async () => {
			log.push('memoryStatus');
			return memory;
		},
		setMemoryEnabled: async (enabled) => {
			log.push(`setMemoryEnabled:${enabled}`);
			memory = { ...memory, enabled };
		},
		clearMemory: async () => {
			log.push('clearMemory');
			memory = { ...memory, bytes: 0 };
		},
		pickFolder: async () => {
			log.push('pickFolder');
			return null;
		},
		...overrides,
	};
	return { deps, log, authMethods, sessionCalls, file: () => file, scope: () => scope, scopeCalls };
}

const DBUS = ['status', 'capabilities', 'models', 'memoryStatus'];
const dbusCalls = (log: string[]) => log.filter((c) => DBUS.includes(c) || c.startsWith('hasKey'));

// `succeed` deja un temporizador de 3 s; se anula para que no cuelgue la corrida.
const realSetTimeout = globalThis.setTimeout;
beforeEach(() => {
	globalThis.setTimeout = ((fn: () => void) => {
		void fn;
		return 0;
	}) as unknown as typeof setTimeout;
});
afterEach(() => {
	globalThis.setTimeout = realSetTimeout;
});

describe('useAssistantSettings: refresh', () => {
	test('con la unidad activa pide estado, capacidades, modelos y clave con la URL guardada', async () => {
		const f = fake({ assistant: { backend: 'openai', url: 'https://api.ejemplo.com/v1' } }, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(f.log).toContain('status');
		expect(f.log).toContain('capabilities');
		expect(f.log).toContain('models');
		expect(f.log).toContain('hasKey:https://api.ejemplo.com/v1');
		expect(s.status.value).toEqual(STATUS);
		expect(s.models.value).toEqual(['llama3']);
		expect(s.hasKey.value).toBe(false);
		expect(s.config.value.backend).toBe('openai');
	});

	test('con la unidad inactiva no se llama a D-Bus', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(dbusCalls(f.log)).toEqual([]);
		expect(s.status.value).toBeNull();
		expect(s.capabilities.value).toBeNull();
		expect(s.models.value).toBeNull();
		expect(s.hasKey.value).toBeUndefined();
		expect(s.unit.value).toEqual(INACTIVE);
	});

	test('si la unidad no se puede leer, queda el error del servicio y no se llama a D-Bus', async () => {
		const f = fake({}, ACTIVE, {
			unitState: async () => {
				throw new Error('sin systemctl');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.unit.value).toBeNull();
		expect(s.error.value).toContain('servicio: ');
		expect(s.error.value).toContain('sin systemctl');
		expect(dbusCalls(f.log)).toEqual([]);
	});

	test('un comando de D-Bus que falla no tira a los demás', async () => {
		const f = fake({}, ACTIVE, {
			status: async () => {
				throw new Error('no contesta');
			},
			hasKey: async () => null,
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.status.value).toBeNull();
		expect(s.capabilities.value).not.toBeNull();
		expect(s.models.value).toEqual(['llama3']);
		expect(s.hasKey.value).toBeNull();
	});

	test('un vasak.conf ilegible deja los valores de fábrica', async () => {
		const f = fake({}, INACTIVE, {
			read: async () => {
				throw new Error('roto');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.config.value.name).toBe('Lince');
		expect(s.nameDraft.value).toBe('Lince');
	});
});

describe('useAssistantSettings: toggleService', () => {
	test('encender actualiza la unidad y consulta al demonio', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(dbusCalls(f.log)).toEqual([]);
		await s.toggleService(true);
		expect(f.log).toContain('setEnabled:true');
		expect(s.unit.value?.active).toBe(true);
		expect(s.status.value).toEqual(STATUS);
		expect(s.busy.value).toBe(false);
	});

	test('apagar vacía lo que el demonio había contestado y no lo consulta', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.status.value).not.toBeNull();
		const antes = dbusCalls(f.log).length;
		await s.toggleService(false);
		expect(s.status.value).toBeNull();
		expect(s.models.value).toBeNull();
		expect(dbusCalls(f.log)).toHaveLength(antes);
	});

	test('si systemctl falla, el error es del servicio y se suelta el ocupado', async () => {
		const f = fake({}, INACTIVE, {
			setEnabled: async () => {
				throw new Error('Access denied');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.toggleService(true);
		expect(s.error.value).toContain('servicio: ');
		expect(s.error.value).toContain('Access denied');
		expect(s.busy.value).toBe(false);
	});
});

describe('useAssistantSettings: saveName', () => {
	test('un nombre inválido no escribe nada', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		s.nameDraft.value = 'x'.repeat(40);
		await s.saveName();
		expect(s.error.value).toBe('nombre inválido');
		expect(f.log).not.toContain('write');
	});

	test('guarda el nombre recortado sin tocar el resto y avisa', async () => {
		const f = fake({ style: { radius: 8 }, assistant: { model: 'm', otra: 1 } }, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		s.nameDraft.value = '  Ada ';
		await s.saveName();
		expect(f.file()).toEqual({
			style: { radius: 8 },
			assistant: { model: 'm', otra: 1, name: 'Ada' },
		});
		expect(s.successMessage.value).toBe('guardado');
		expect(s.config.value.name).toBe('Ada');
	});

	test('un nombre vacío borra la clave y vuelve al de fábrica', async () => {
		const f = fake({ assistant: { name: 'Ada' } }, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		s.nameDraft.value = '  ';
		await s.saveName();
		expect(f.file()).toEqual({ assistant: {} });
		expect(s.config.value.name).toBe('Lince');
	});

	test('si no hay vasak.conf para escribir, avisa del error', async () => {
		const f = fake({}, INACTIVE, { read: async () => null });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.saveName();
		expect(s.error.value).toContain('no se guardó');
		expect(s.successMessage.value).toBe('');
	});
});

describe('useAssistantSettings: saveModel', () => {
	test('un borrador inválido señala los errores y no escribe ni reinicia', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.draft.value = { backend: 'openai', url: 'http://api.ejemplo.com', model: '', remote: true };
		await s.saveModel();
		expect(s.modelErrors.value).toEqual([
			'views.assistant.errors.remoteHttps',
			'views.assistant.errors.remoteModel',
		]);
		expect(f.log).toEqual([]);
	});

	test('guarda el modelo por setProvider, no toca vasak.conf y espera la confirmación para reiniciar', async () => {
		const initial = { style: { radius: 8 }, assistant: { name: 'Ada', futura: true } };
		const f = fake(structuredClone(initial), ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.draft.value = {
			backend: 'openai',
			url: 'https://api.ejemplo.com/v1',
			model: 'gpt-x',
			remote: true,
		};
		await s.saveModel();
		expect(f.log).toContain('setProvider:openai|https://api.ejemplo.com/v1|gpt-x|true');
		// Regresión: el cuarteto backend/url/model/allow_remote ya no se escribe en vasak.conf.
		expect(f.log).not.toContain('write');
		expect(f.file()).toEqual(initial);
		expect(s.modelErrors.value).toEqual([]);
		expect(f.log).not.toContain('restart');
		expect(s.restartPending.value).toBe(true);
		expect(s.confirmingRestart.value).toBe(true);
		await s.confirmRestart();
		expect(f.log).toContain('restart');
		expect(f.log.indexOf('setProvider:openai|https://api.ejemplo.com/v1|gpt-x|true')).toBeLessThan(
			f.log.indexOf('restart')
		);
		expect(s.restartPending.value).toBe(false);
		expect(s.successMessage.value).toBe('guardado');
	});

	test('con el servicio apagado guarda el proveedor pero no pide ni hace reinicio', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.draft.value = { ...s.draft.value, model: 'llama3' };
		await s.saveModel();
		expect(f.log).toContain('setProvider:ollama|http://127.0.0.1:11434|llama3|false');
		expect(f.log).not.toContain('write');
		expect(f.log).not.toContain('restart');
		expect(s.confirmingRestart.value).toBe(false);
		expect(s.restartPending.value).toBe(false);
	});

	test('si el reinicio confirmado falla, el error es del servicio y no hay aviso de éxito', async () => {
		const f = fake({}, ACTIVE, {
			restart: async () => {
				throw new Error('no reinicia');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.saveModel();
		await s.confirmRestart();
		expect(s.error.value).toContain('servicio:');
		expect(s.error.value).toContain('no reinicia');
		expect(s.error.value).not.toContain('no se guardó');
		expect(s.successMessage.value).toBe('');
		expect(s.busy.value).toBe(false);
	});

	test('si el demonio rechaza el proveedor, muestra el motivo y no abre la confirmación', async () => {
		const f = fake({}, ACTIVE, {
			setProvider: async () => {
				throw 'El asistente rechazó el proveedor: revisá la dirección';
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.saveModel();
		expect(s.error.value).toContain('El asistente rechazó el proveedor');
		expect(s.confirmingRestart.value).toBe(false);
		expect(s.restartPending.value).toBe(false);
	});
});

const UPDATE_MESSAGE =
	'El servicio instalado no permite elegir el proveedor: actualizá vasak-assistant.';
const preset = (id: string) => {
	const found = ASSISTANT_PRESETS.find((candidate) => candidate.id === id);
	if (!found) throw new Error(`no hay un preset ${id}`);
	return found;
};
const stored = (over: Partial<AssistantProvider> = {}): AssistantProvider => ({
	backend: 'openai',
	url: 'https://generativelanguage.googleapis.com/v1beta/openai/',
	model: 'gemini-2.5-flash',
	allowRemote: true,
	authMethod: 'api_key',
	...over,
});

describe('useAssistantSettings: selectPreset', () => {
	test('guarda la clave antes que el proveedor y abre la confirmación del reinicio', async () => {
		const gemini = preset('gemini');
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset(gemini, ' AIza-clave ');
		const setKey = f.log.indexOf(`setKey:${gemini.url}`);
		const setProvider = f.log.findIndex((c) => c.startsWith('setProvider:'));
		expect(setKey).toBeGreaterThanOrEqual(0);
		expect(setKey).toBeLessThan(setProvider);
		expect(f.log[setProvider]).toBe(`setProvider:openai|${gemini.url}|gemini-2.5-flash|true`);
		expect(f.log).not.toContain('restart');
		expect(s.restartPending.value).toBe(true);
		expect(s.confirmingRestart.value).toBe(true);
		expect(s.keyDraft.value).toBe('');
		expect(s.error.value).toBe('');
	});

	test('no reinicia hasta confirmar, y al confirmar reinicia y refresca', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(f.log).not.toContain('restart');
		f.log.length = 0;
		await s.confirmRestart();
		expect(f.log[0]).toBe('restart');
		expect(f.log).toContain('getProvider');
		expect(s.confirmingRestart.value).toBe(false);
		expect(s.restartPending.value).toBe(false);
	});

	test('con la unidad apagada no guarda nada: sin servicio no hay a quién pedírselo', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(f.log).toEqual([]);
		expect(s.confirmingRestart.value).toBe(false);
	});

	test('un preset deshabilitado no hace nada', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset({ ...preset('groq'), enabled: false }, 'clave');
		expect(f.log).toEqual([]);
	});

	test('sin clave nueva usa la ya guardada y no vuelve a llamar a setKey', async () => {
		const nvidia = preset('nvidia');
		const f = fake({}, ACTIVE, {
			hasKey: async (url) => {
				f.log.push(`hasKey:${url}`);
				return true;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset(nvidia);
		expect(f.log).toContain(`hasKey:${nvidia.url}`);
		expect(f.log.some((c) => c.startsWith('setKey:'))).toBe(false);
		expect(f.log.some((c) => c.startsWith('setProvider:'))).toBe(true);
		expect(s.confirmingRestart.value).toBe(true);
	});

	test('sin clave nueva ni guardada pide la clave y no guarda el proveedor', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset(preset('nvidia'));
		expect(s.error.value).toBe('falta la clave');
		expect(f.log.some((c) => c.startsWith('setKey:') || c.startsWith('setProvider:'))).toBe(false);
		expect(s.confirmingRestart.value).toBe(false);
	});

	test('un preset local no pide clave ni la guarda', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset(preset('ollama'));
		// Lo que viene después de guardar es el refresco, que sí consulta la clave.
		const saved = f.log.indexOf('setProvider:ollama|http://127.0.0.1:11434||false');
		expect(saved).toBe(0);
		expect(f.log.some((c) => c.startsWith('setKey:'))).toBe(false);
		expect(s.error.value).toBe('');
	});

	test('si setProvider falla no queda la confirmación abierta ni el cambio pendiente', async () => {
		const f = fake({}, ACTIVE, {
			setProvider: async () => {
				throw UPDATE_MESSAGE;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(s.confirmingRestart.value).toBe(false);
		expect(s.restartPending.value).toBe(false);
		expect(s.busy.value).toBe(false);
	});

	test('un demonio viejo (UnknownMethod) cae en el aviso de actualizar, no en un error genérico', async () => {
		const f = fake({}, ACTIVE, {
			setProvider: async () => {
				throw UPDATE_MESSAGE;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(s.error.value).toContain('actualizá vasak-assistant');
		expect(s.successMessage.value).toBe('');
	});
});

describe('useAssistantSettings: demonio viejo o sin lectura del proveedor', () => {
	test('selectPreset sale antes de guardar la clave: nada se guarda si no hay dónde poner el proveedor', async () => {
		const f = fake({}, ACTIVE, { getProvider: async () => null });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(f.log).toEqual([]);
		expect(s.keyDraft.value).toBe('');
		expect(s.confirmingRestart.value).toBe(false);
	});

	test('si setProvider falla con una clave recién guardada, el error avisa que la clave quedó', async () => {
		const f = fake({}, ACTIVE, {
			setProvider: async () => {
				throw 'rechazado';
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(f.log.some((c) => c.startsWith('setKey:'))).toBe(true);
		expect(s.error.value).toContain('rechazado');
		expect(s.error.value).toContain('la clave quedó guardada');
		expect(s.modelPending.value).toBe(false);
		expect(s.restartPending.value).toBe(false);
		expect(s.confirmingRestart.value).toBe(false);
	});

	test('si setProvider falla sin clave nueva no se menciona la clave', async () => {
		const f = fake({}, ACTIVE, {
			hasKey: async () => true,
			setProvider: async () => {
				throw 'rechazado';
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'));
		expect(s.error.value).toContain('rechazado');
		expect(s.error.value).not.toContain('la clave quedó guardada');
	});

	test('saveKey no guarda contra una URL obsoleta cuando no hay lectura válida del proveedor', async () => {
		for (const getProvider of [
			async () => null,
			async () => {
				throw new Error('bus caído');
			},
		]) {
			const f = fake(
				{ assistant: { backend: 'openai', url: 'https://api.ejemplo.com/v1' } },
				ACTIVE,
				{
					getProvider,
				}
			);
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			f.log.length = 0;
			s.keyDraft.value = 'sk-clave';
			await s.saveKey();
			expect(f.log.some((c) => c.startsWith('setKey:'))).toBe(false);
		}
	});

	test('con un proveedor válido saveKey sí guarda la clave contra la URL guardada', async () => {
		const f = fake({ assistant: { backend: 'openai', url: 'https://api.ejemplo.com/v1' } }, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.keyDraft.value = 'sk-clave';
		await s.saveKey();
		expect(f.log).toContain('setKey:https://api.ejemplo.com/v1');
	});
});

describe('useAssistantSettings: confirmación del reinicio', () => {
	test('cancelar cierra el diálogo pero deja el cambio guardado y pendiente', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'), 'gsk-clave');
		f.log.length = 0;
		s.cancelRestart();
		expect(s.confirmingRestart.value).toBe(false);
		expect(s.restartPending.value).toBe(true);
		expect(f.log).toEqual([]);
		expect(f.log).not.toContain('restart');
		// Se puede volver a pedir más tarde.
		s.askRestart();
		expect(s.confirmingRestart.value).toBe(true);
	});

	test('confirmar sin haber abierto el diálogo no reinicia', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.confirmRestart();
		expect(f.log).toEqual([]);
	});

	test('con la unidad apagada askRestart no abre el diálogo', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.askRestart();
		expect(s.confirmingRestart.value).toBe(false);
	});
});

describe('useAssistantSettings: proveedor guardado en el demonio', () => {
	test('con un demonio viejo (GetProvider null) vasak.conf deja de valer como selección y vuelve lo por omisión', async () => {
		const f = fake(
			{ assistant: { backend: 'openai', url: 'https://api.ejemplo.com/v1' } },
			ACTIVE,
			{
				getProvider: async () => null,
			}
		);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.provider.value).toBeNull();
		expect(s.providerErrors.value).toEqual([]);
		expect(s.config.value.backend).toBe('ollama');
		expect(s.config.value.url).toBe('http://127.0.0.1:11434');
		expect(s.config.value.model).toBe('');
		expect(s.config.value.allowRemote).toBe(false);
		expect(s.draft.value).toEqual({
			backend: 'ollama',
			url: 'http://127.0.0.1:11434',
			model: '',
			remote: false,
		});
		expect(s.modelChoice.value).toBe('');
		expect(s.error.value).toBe('');
	});

	test('si GetProvider falla también se descarta lo de vasak.conf', async () => {
		const f = fake(
			{ assistant: { backend: 'openai', url: 'https://api.ejemplo.com/v1' } },
			ACTIVE,
			{
				getProvider: async () => {
					throw new Error('bus caído');
				},
			}
		);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.provider.value).toBeUndefined();
		expect(s.config.value.url).toBe('http://127.0.0.1:11434');
		expect(s.draft.value.backend).toBe('ollama');
	});

	test('Anthropic guardado en el demonio se lee tal cual, sin pisarlo por Ollama', async () => {
		const f = fake({}, ACTIVE, {
			getProvider: async () =>
				stored({ backend: 'anthropic', url: 'https://api.anthropic.com/v1', model: 'claude-x' }),
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.config.value.backend).toBe('anthropic');
		expect(s.draft.value.backend).toBe('anthropic');
		expect(s.config.value.url).toBe('https://api.anthropic.com/v1');
	});

	test('lo guardado en el demonio pisa lo que dice vasak.conf', async () => {
		const f = fake({ assistant: { backend: 'ollama', url: 'http://127.0.0.1:11434' } }, ACTIVE, {
			getProvider: async () => stored(),
			models: async () => ['gemini-2.5-flash'],
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.provider.value).toEqual(stored());
		expect(s.config.value.backend).toBe('openai');
		expect(s.config.value.url).toBe(stored().url);
		expect(s.config.value.model).toBe('gemini-2.5-flash');
		expect(s.config.value.allowRemote).toBe(true);
		expect(s.draft.value).toEqual({
			backend: 'openai',
			url: stored().url,
			model: 'gemini-2.5-flash',
			remote: true,
		});
		expect(s.providerErrors.value).toEqual([]);
		expect(s.modelPending.value).toBe(false);
	});

	test('una configuración rechazada se expone como error y no rompe la lectura', async () => {
		const f = fake({}, ACTIVE, {
			getProvider: async () =>
				stored({ url: 'http://api.ejemplo.com/v1', model: '', allowRemote: true }),
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.providerErrors.value).toEqual([
			'views.assistant.errors.remoteHttps',
			'views.assistant.errors.remoteModel',
		]);
		expect(s.error.value).toBe('');
		expect(s.busy.value).toBe(false);
	});

	test('si GetProvider falla el proveedor queda sin leer y el resto de la pantalla carga', async () => {
		const f = fake({}, ACTIVE, {
			getProvider: async () => {
				throw new Error('bus caído');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.provider.value).toBeUndefined();
		expect(s.status.value).not.toBeNull();
	});

	test('con la unidad apagada no se lee el proveedor del demonio', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(f.log).not.toContain('getProvider');
		expect(s.provider.value).toBeUndefined();
	});
});

describe('useAssistantSettings: modelo de la lista viva', () => {
	const cloud = (f: { models?: string[]; model?: string }) =>
		fake({}, ACTIVE, {
			getProvider: async () => stored({ model: f.model ?? 'gemini-2.5-flash' }),
			models: async () => f.models ?? ['gemini-2.5-flash', 'gemini-2.5-pro'],
		});

	test('tras aplicar un preset de nube hay que elegir un modelo antes de darlo por bueno', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.modelPending.value).toBe(false);
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(s.modelPending.value).toBe(true);
	});

	test('un preset local no exige elegir modelo', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('ollama'));
		expect(s.modelPending.value).toBe(false);
	});

	test('lo guardado de nube con un modelo que ya no está en la lista queda pendiente', async () => {
		const f = cloud({ model: 'modelo-retirado' });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.modelPending.value).toBe(true);
	});

	test('lo guardado de nube sin modelo queda pendiente aunque no haya lista', async () => {
		const f = fake({}, ACTIVE, {
			getProvider: async () => stored({ model: '' }),
			models: async () => {
				throw new Error('sin lista');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.modelPending.value).toBe(true);
	});

	test('rechaza un modelo fuera de la lista viva y no guarda nada', async () => {
		const f = cloud({});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.modelChoice.value = 'modelo-inventado';
		await s.selectModel();
		expect(f.log.some((c) => c.startsWith('setProvider:'))).toBe(false);
		expect(s.confirmingRestart.value).toBe(false);
	});

	test('un modelo vacío no se guarda', async () => {
		const f = cloud({});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.modelChoice.value = '   ';
		await s.selectModel();
		expect(f.log.some((c) => c.startsWith('setProvider:'))).toBe(false);
	});

	test('elegir uno de la lista lo guarda, apaga el pendiente y pide confirmar el reinicio', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('gemini'), 'AIza-clave');
		s.cancelRestart();
		expect(s.modelPending.value).toBe(true);
		// El demonio ya devuelve el proveedor guardado y su lista viva.
		f.deps.getProvider = async () => stored();
		f.deps.models = async () => ['gemini-2.5-flash', 'gemini-2.5-pro'];
		await s.refresh();
		f.log.length = 0;
		s.modelChoice.value = 'gemini-2.5-pro';
		await s.selectModel();
		expect(f.log).toContain(`setProvider:openai|${stored().url}|gemini-2.5-pro|true`);
		expect(s.modelPending.value).toBe(false);
		expect(s.confirmingRestart.value).toBe(true);
	});

	test('sin lista viva (no se pudo pedir) se acepta el texto elegido', async () => {
		const f = fake({}, ACTIVE, {
			getProvider: async () => stored({ model: '' }),
			models: async () => {
				throw new Error('sin lista');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.modelChoice.value = 'gemini-2.5-pro';
		await s.selectModel();
		expect(f.log).toContain(`setProvider:openai|${stored().url}|gemini-2.5-pro|true`);
	});
});

describe('useAssistantSettings: carpetas de Lince', () => {
	const roots = (f: Fake) => f.scope().filesRoots;

	test('agregar abre el selector, guarda el alcance por D-Bus con la carpeta nueva y reinicia si corre', async () => {
		const f = fake({ assistant: { name: 'Ada', lince_files_roots: ['/a'] } }, ACTIVE, {
			pickFolder: async () => '/b',
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.addFilesRoot();
		expect(roots(f)).toEqual(['/a', '/b']);
		// Va por `setScope`: `vasak.conf` no se toca.
		expect(f.log).not.toContain('write');
		expect(f.scopeCalls).toHaveLength(1);
		expect(f.log.indexOf('setScope')).toBeLessThan(f.log.indexOf('restart'));
		expect(s.config.value.filesRoots).toEqual(['/a', '/b']);
		expect(s.successMessage.value).toBe('guardado');
	});

	test('con el servicio apagado agrega pero no reinicia', async () => {
		const f = fake({}, INACTIVE, { pickFolder: async () => '/b' });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.addFilesRoot();
		expect(roots(f)).toEqual(['/b']);
		expect(f.log).not.toContain('restart');
	});

	test('una carpeta que ya estaba no se duplica ni escribe', async () => {
		const f = fake({ assistant: { lince_files_roots: ['/a'] } }, ACTIVE, {
			pickFolder: async () => '/a',
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.addFilesRoot();
		expect(roots(f)).toEqual(['/a']);
		expect(f.log).not.toContain('setScope');
		expect(f.log).not.toContain('restart');
	});

	test('cancelar el selector no escribe ni reinicia', async () => {
		const f = fake({ assistant: { lince_files_roots: ['/a'] } }, ACTIVE, {
			pickFolder: async () => null,
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.addFilesRoot();
		expect(f.log).not.toContain('setScope');
		expect(f.log).not.toContain('restart');
		expect(s.successMessage.value).toBe('');
	});

	test('quitar guarda el alcance por D-Bus sin esa carpeta y reinicia si corre', async () => {
		const f = fake({ assistant: { lince_files_roots: ['/a', '/b'] } }, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.removeFilesRoot('/a');
		expect(roots(f)).toEqual(['/b']);
		expect(f.log).toContain('restart');
	});

	test('quitar la última carpeta deja la lista vacía', async () => {
		const f = fake({ assistant: { lince_files_roots: ['/a'] } }, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.removeFilesRoot('/a');
		expect(roots(f)).toEqual([]);
	});

	test('si el reinicio falla, config se reconcilia con lo persistido y queda el error', async () => {
		const f = fake({ assistant: { lince_files_roots: ['/a', '/b'] } }, ACTIVE, {
			restart: async () => {
				throw new Error('boom');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.removeFilesRoot('/a');
		expect(roots(f)).toEqual(['/b']);
		expect(s.error.value).toContain('boom');
		expect(s.config.value.filesRoots).toEqual(['/b']);
	});

	test('si el selector falla, queda el error de guardado y no se escribe ni se relanza', async () => {
		const f = fake({ assistant: { lince_files_roots: ['/a'] } }, ACTIVE, {
			pickFolder: async () => {
				throw new Error('sin selector');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.addFilesRoot();
		expect(s.error.value).toContain('sin selector');
		expect(f.log).not.toContain('setScope');
	});
});

describe('useAssistantSettings: saveKey', () => {
	const SECRET = 'sk-SECRETISIMA';

	test('una clave vacía no llama al servicio', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.keyDraft.value = '   ';
		await s.saveKey();
		expect(s.error.value).toBe('falta la clave');
		expect(f.log.some((c) => c.startsWith('setKey'))).toBe(false);
	});

	test('envía la clave con la URL guardada, no la del borrador, y vacía el campo', async () => {
		let enviada: [string, string] | null = null;
		const f = fake({ assistant: { backend: 'openai', url: 'https://guardada.com/v1' } }, ACTIVE, {
			setKey: async (url, key) => {
				enviada = [url, key];
			},
			hasKey: async () => true,
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		// Con el borrador de la URL sin guardar la clave no sale (ver canSaveKey).
		s.draft.value = { ...s.draft.value, url: 'https://sin-guardar.com/v1' };
		s.keyDraft.value = `  ${SECRET} `;
		await s.saveKey();
		expect(enviada).toBeNull();
		s.draft.value = { ...s.draft.value, url: 'https://guardada.com/v1' };
		await s.saveKey();
		expect(enviada).toEqual(['https://guardada.com/v1', SECRET]);
		expect(s.keyDraft.value).toBe('');
		expect(s.hasKey.value).toBe(true);
		expect(s.successMessage.value).toBe('guardado');
	});

	test('si el servicio la rechaza, el campo se vacía igual y el error no repite la clave', async () => {
		const f = fake({}, ACTIVE, {
			setKey: async () => {
				throw new Error('El servicio rechazó la clave');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.keyDraft.value = SECRET;
		await s.saveKey();
		expect(s.keyDraft.value).toBe('');
		expect(s.error.value).toContain('no se guardó');
		expect(s.error.value).not.toContain('SECRETISIMA');
		expect(s.successMessage.value).toBe('');
	});

	test('la clave no se escribe en ningún registro ni en vasak.conf', async () => {
		const f = fake({ assistant: { backend: 'openai' } }, ACTIVE);
		const consola: string[] = [];
		const originales = { log: console.log, error: console.error, warn: console.warn };
		for (const k of ['log', 'error', 'warn'] as const) {
			console[k] = (...args: unknown[]) => {
				consola.push(args.map(String).join(' '));
			};
		}
		try {
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			s.keyDraft.value = SECRET;
			await s.saveKey();
		} finally {
			Object.assign(console, originales);
		}
		expect(consola.join('\n')).not.toContain('SECRETISIMA');
		expect(JSON.stringify(f.file())).not.toContain('SECRETISIMA');
		expect(f.log.join('\n')).not.toContain('SECRETISIMA');
	});

	test('con el servicio apagado la clave no sale y el campo queda como estaba', async () => {
		let llamadas = 0;
		const f = fake({ assistant: { backend: 'openai' } }, INACTIVE, {
			setKey: async () => {
				llamadas++;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.keyDraft.value = SECRET;
		await s.saveKey();
		expect(llamadas).toBe(0);
		expect(s.error.value).toBe('');
		expect(s.keyDraft.value).toBe(SECRET);
	});

	test('con la URL del borrador sin guardar la clave no sale', async () => {
		let llamadas = 0;
		const f = fake({ assistant: { backend: 'openai', url: 'https://guardada.com/v1' } }, ACTIVE, {
			setKey: async () => {
				llamadas++;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.draft.value = { ...s.draft.value, url: 'https://otra.com/v1' };
		s.keyDraft.value = SECRET;
		await s.saveKey();
		expect(llamadas).toBe(0);
	});

	test('si la consulta posterior falla, queda lo que se sabía y el guardado cuenta como hecho', async () => {
		const f = fake({}, ACTIVE, {
			hasKey: async () => {
				if (f.log.some((c) => c.startsWith('setKey'))) throw new Error('sin respuesta');
				return false;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.keyDraft.value = SECRET;
		await s.saveKey();
		expect(s.hasKey.value).toBe(false);
		expect(s.successMessage.value).toBe('guardado');
	});
});

describe('useAssistantSettings: memoria', () => {
	test('con la unidad activa pide el estado de la memoria al refrescar', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(f.log).toContain('memoryStatus');
		expect(s.memoryStatus.value).toEqual(MEMORY);
	});

	test('con la unidad inactiva no se pide y queda sin preguntar', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(f.log).not.toContain('memoryStatus');
		expect(s.memoryStatus.value).toBeUndefined();
	});

	test('un demonio viejo (null) deja la fila en «no soportado», sin error', async () => {
		const f = fake({}, ACTIVE, { memoryStatus: async () => null });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.memoryStatus.value).toBeNull();
		expect(s.memoryError.value).toBe('');
	});

	test('una llamada rechazada guarda el motivo y no se disfraza de demonio viejo', async () => {
		const f = fake({}, ACTIVE, {
			memoryStatus: () => {
				throw new Error('llavero bloqueado');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.memoryStatus.value).toBeUndefined();
		expect(s.memoryError.value).toContain('llavero bloqueado');
		// Lo demás se cargó igual.
		expect(s.status.value).toEqual(STATUS);
	});

	test('el motivo se limpia con una lectura exitosa', async () => {
		let falla = true;
		const f = fake({}, ACTIVE, {
			memoryStatus: async () => {
				if (falla) throw new Error('sin respuesta');
				return MEMORY;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.memoryError.value).toContain('sin respuesta');
		falla = false;
		await s.refresh();
		expect(s.memoryError.value).toBe('');
		expect(s.memoryStatus.value).toEqual(MEMORY);
	});

	test('con la unidad inactiva no queda ningún error de lectura', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.memoryError.value).toBe('');
	});

	test('encender la memoria la pide, refresca el estado y no borra nada', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.toggleMemory(true);
		expect(f.log).toEqual(['setMemoryEnabled:true', 'memoryStatus']);
		expect(s.memoryStatus.value?.enabled).toBe(true);
		expect(s.busy.value).toBe(false);
	});

	test('apagar la memoria conserva lo aprendido: no llama a borrar', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.toggleMemory(true);
		f.log.length = 0;
		await s.toggleMemory(false);
		expect(f.log).toEqual(['setMemoryEnabled:false', 'memoryStatus']);
		expect(f.log).not.toContain('clearMemory');
		expect(s.memoryStatus.value?.bytes).toBe(4096);
	});

	test('si el servicio rechaza el cambio, avisa y vuelve a leer el estado real', async () => {
		const f = fake({}, ACTIVE, {
			setMemoryEnabled: async () => {
				throw new Error('llavero bloqueado');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.toggleMemory(true);
		expect(s.error.value).toContain('memoria: ');
		expect(s.error.value).toContain('llavero bloqueado');
		expect(f.log).toContain('memoryStatus');
		expect(s.busy.value).toBe(false);
	});

	test('«borrar» sólo abre la confirmación: no llama al demonio', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.clearMemory();
		expect(s.confirmingClear.value).toBe(true);
		expect(f.log).toEqual([]);
	});

	test('cancelar cierra la confirmación y no borra', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.clearMemory();
		s.cancelClear();
		expect(s.confirmingClear.value).toBe(false);
		expect(f.log).not.toContain('clearMemory');
	});

	test('confirmar cierra el diálogo, borra y refresca el tamaño', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.clearMemory();
		f.log.length = 0;
		await s.confirmClear();
		expect(s.confirmingClear.value).toBe(false);
		expect(f.log).toEqual(['clearMemory', 'memoryStatus']);
		expect(s.memoryStatus.value?.bytes).toBe(0);
	});

	test('si borrar falla, el diálogo se cierra, avisa y vuelve a leer el estado', async () => {
		const f = fake({}, ACTIVE, {
			clearMemory: async () => {
				throw new Error('AccessDenied');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.clearMemory();
		f.log.length = 0;
		await s.confirmClear();
		expect(s.confirmingClear.value).toBe(false);
		expect(s.error.value).toContain('memoria: ');
		expect(f.log).toContain('memoryStatus');
		expect(s.busy.value).toBe(false);
	});

	test('si la lectura posterior falla, queda el motivo y no «demonio viejo»', async () => {
		let borrada = false;
		const f = fake({}, ACTIVE, {
			clearMemory: async () => {
				borrada = true;
			},
			memoryStatus: async () => {
				if (borrada) throw new Error('sin respuesta');
				return MEMORY;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.clearMemory();
		await s.confirmClear();
		expect(s.memoryStatus.value).toBeUndefined();
		expect(s.memoryError.value).toContain('sin respuesta');
	});

	test('confirmar sin haber abierto la confirmación no borra', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.confirmClear();
		expect(f.log).toEqual([]);
		expect(s.busy.value).toBe(false);
	});

	test('confirmar después de cancelar no borra', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.clearMemory();
		s.cancelClear();
		f.log.length = 0;
		await s.confirmClear();
		expect(f.log).not.toContain('clearMemory');
	});

	test('con la confirmación abierta borra una sola vez, y una segunda confirmación ya no borra', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.clearMemory();
		f.log.length = 0;
		await s.confirmClear();
		await s.confirmClear();
		expect(f.log.filter((c) => c === 'clearMemory')).toHaveLength(1);
	});

	test('dos «confirmar borrar» seguidos, sin esperar, borran una sola vez', async () => {
		const pendientes: Array<() => void> = [];
		let llamadas = 0;
		const f = fake({}, ACTIVE, {
			clearMemory: () => {
				llamadas++;
				return new Promise<void>((ok) => {
					pendientes.push(ok);
				});
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.clearMemory();
		const primera = s.confirmClear();
		const segunda = s.confirmClear();
		for (const ok of pendientes) ok();
		await Promise.all([primera, segunda]);
		expect(llamadas).toBe(1);
		expect(s.busy.value).toBe(false);
	});

	test('dos cambios de la memoria seguidos, sin esperar, se piden una sola vez', async () => {
		const pendientes: Array<() => void> = [];
		let llamadas = 0;
		const f = fake({}, ACTIVE, {
			setMemoryEnabled: () => {
				llamadas++;
				return new Promise<void>((ok) => {
					pendientes.push(ok);
				});
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		const primera = s.toggleMemory(true);
		const segunda = s.toggleMemory(true);
		for (const ok of pendientes) ok();
		await Promise.all([primera, segunda]);
		expect(llamadas).toBe(1);
		expect(s.busy.value).toBe(false);
	});
});

describe('useAssistantSettings: encender la memoria con el servicio apagado', () => {
	// La espera entre intentos es de medio segundo: se adelanta el reloj para que no se duerma.
	beforeEach(() => {
		globalThis.setTimeout = ((fn: () => void) => {
			queueMicrotask(fn);
			return 0;
		}) as unknown as typeof setTimeout;
	});

	test('con el servicio apagado lo enciende, espera a que conteste y recién entonces habilita la memoria', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.enableMemory();
		const enable = f.log.indexOf('setEnabled:true');
		const habilita = f.log.indexOf('setMemoryEnabled:true');
		expect(enable).toBeGreaterThanOrEqual(0);
		expect(habilita).toBeGreaterThan(enable);
		// Antes de habilitar, el demonio ya había contestado el estado de la memoria.
		expect(f.log.slice(enable, habilita)).toContain('memoryStatus');
		expect(s.unit.value?.active).toBe(true);
		expect(s.memoryStatus.value?.enabled).toBe(true);
		expect(s.error.value).toBe('');
		expect(s.busy.value).toBe(false);
	});

	test('si el servicio tarda en contestar, reintenta hasta que esté listo y no habilita antes', async () => {
		let lecturas = 0;
		const f = fake({}, INACTIVE, {
			memoryStatus: async () => {
				lecturas++;
				// Las dos primeras lecturas, el demonio todavía no responde.
				if (lecturas <= 2) throw new Error('el demonio arranca');
				return { ...MEMORY };
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		lecturas = 0;
		await s.enableMemory();
		expect(lecturas).toBeGreaterThanOrEqual(3);
		expect(f.log).toContain('setMemoryEnabled:true');
		expect(s.error.value).toBe('');
	});

	test('si el servicio nunca queda listo, no habilita la memoria y deja el error', async () => {
		const f = fake({}, INACTIVE, {
			memoryStatus: async () => {
				throw new Error('sin respuesta');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.enableMemory();
		expect(f.log).toContain('setEnabled:true');
		expect(f.log).not.toContain('setMemoryEnabled:true');
		expect(s.error.value).toContain('memoria: ');
		expect(s.busy.value).toBe(false);
	});

	test('con el servicio ya activo sólo habilita la memoria: no lo vuelve a encender', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.enableMemory();
		expect(f.log).toEqual(['setMemoryEnabled:true', 'memoryStatus']);
		expect(f.log).not.toContain('setEnabled:true');
		expect(s.memoryStatus.value?.enabled).toBe(true);
	});

	test('apagar la memoria sigue siendo sólo apagarla: no toca el servicio ni borra', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.enableMemory();
		f.log.length = 0;
		await s.toggleMemory(false);
		expect(f.log).toEqual(['setMemoryEnabled:false', 'memoryStatus']);
		expect(f.log.some((c) => c.startsWith('setEnabled'))).toBe(false);
		expect(f.log).not.toContain('clearMemory');
	});

	test('mientras ya hay una operación en curso, no hace nada', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		const primera = s.enableMemory();
		const segunda = s.enableMemory();
		await Promise.all([primera, segunda]);
		expect(f.log.filter((c) => c === 'setEnabled:true')).toHaveLength(1);
		expect(f.log.filter((c) => c === 'setMemoryEnabled:true')).toHaveLength(1);
	});
});

describe('la lectura del consentimiento', () => {
	const deferred = <T>() => {
		let resolve!: (v: T) => void;
		const promise = new Promise<T>((ok) => {
			resolve = ok;
		});
		return { promise, resolve };
	};

	test('una lectura vieja que termina después de una nueva no la pisa', async () => {
		const vieja = deferred<Record<string, 'allowed' | 'denied' | 'unknown'>>();
		const nueva = deferred<Record<string, 'allowed' | 'denied' | 'unknown'>>();
		const respuestas = [vieja.promise, nueva.promise];
		const s = useAssistantSettings(
			MESSAGES,
			fake({}, INACTIVE, { decisions: () => respuestas.shift() ?? nueva.promise }).deps
		);
		const a = s.refresh();
		const b = s.refresh();
		nueva.resolve({ files: 'allowed' });
		await b;
		vieja.resolve({ files: 'denied' });
		await a;
		expect(s.consent.value).toEqual({ files: 'allowed' });
	});

	test('si la lectura falla no se borran las decisiones y se avisa en su propio error', async () => {
		let falla = false;
		const s = useAssistantSettings(
			MESSAGES,
			fake({}, INACTIVE, {
				decisions: async () => {
					if (falla) throw new Error('bus caído');
					return { files: 'allowed' };
				},
			}).deps
		);
		await s.refresh();
		expect(s.consentLoaded.value).toBe(true);
		falla = true;
		await s.refresh();
		expect(s.consent.value).toEqual({ files: 'allowed' });
		expect(s.consentError.value).toBe('lectura: Error: bus caído');
		expect(s.error.value).toBe('');
		falla = false;
		await s.refresh();
		expect(s.consentError.value).toBe('');
	});

	test('sin una primera lectura buena no está cargado', async () => {
		const s = useAssistantSettings(
			MESSAGES,
			fake({}, INACTIVE, {
				decisions: async () => {
					throw new Error('x');
				},
			}).deps
		);
		await s.refresh();
		expect(s.consentLoaded.value).toBe(false);
		expect(s.consentError.value).not.toBe('');
	});
});

describe('useAssistantSettings: sitios web de Lince', () => {
	const hosts = (f: Fake) => f.scope().webAllowedHosts;

	test('agregar normaliza el host, guarda el alcance por D-Bus, vacía el borrador y reinicia si corre', async () => {
		const f = fake({ assistant: { name: 'Ada', web_allowed_hosts: ['a.com'] } }, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.webHostDraft.value = ' https://Es.Wikipedia.org:8443/wiki/X ';
		await s.addWebHost();
		expect(hosts(f)).toEqual(['a.com', 'es.wikipedia.org']);
		// Va por `setScope`: `vasak.conf` no se toca.
		expect(f.log).not.toContain('write');
		expect(f.scopeCalls).toHaveLength(1);
		expect(f.log.indexOf('setScope')).toBeLessThan(f.log.indexOf('restart'));
		expect(s.config.value.webAllowedHosts).toEqual(['a.com', 'es.wikipedia.org']);
		expect(s.webHostDraft.value).toBe('');
		expect(s.successMessage.value).toBe('guardado');
	});

	test('con el servicio apagado agrega pero no reinicia', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.addWebHost('b.org');
		expect(hosts(f)).toEqual(['b.org']);
		expect(f.log).not.toContain('restart');
	});

	test('un host repetido (aunque venga como URL) no se duplica ni escribe', async () => {
		const f = fake({ assistant: { web_allowed_hosts: ['a.com'] } }, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.addWebHost('HTTPS://A.com/x');
		expect(hosts(f)).toEqual(['a.com']);
		expect(f.log).not.toContain('setScope');
		expect(f.log).not.toContain('restart');
	});

	test('un borrador vacío o sin host no escribe ni reinicia', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		s.webHostDraft.value = '   ';
		await s.addWebHost();
		await s.addWebHost('https://');
		expect(f.log).not.toContain('setScope');
		expect(f.log).not.toContain('restart');
	});

	test('quitar guarda el alcance por D-Bus sin ese host y reinicia si corre', async () => {
		const f = fake({ assistant: { web_allowed_hosts: ['a.com', 'b.org'] } }, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.removeWebHost('a.com');
		expect(hosts(f)).toEqual(['b.org']);
		expect(f.log).toContain('restart');
	});

	test('quitar el último host deja la lista vacía', async () => {
		const f = fake({ assistant: { web_allowed_hosts: ['a.com'] } }, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.removeWebHost('a.com');
		expect(hosts(f)).toEqual([]);
	});

	test('si el reinicio falla, config se reconcilia con lo persistido y queda el error', async () => {
		const f = fake({ assistant: { web_allowed_hosts: ['a.com', 'b.org'] } }, ACTIVE, {
			restart: async () => {
				throw new Error('boom');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.removeWebHost('a.com');
		expect(hosts(f)).toEqual(['b.org']);
		expect(s.error.value).toContain('boom');
		expect(s.config.value.webAllowedHosts).toEqual(['b.org']);
	});
});

describe('useAssistantSettings: alcance fino por D-Bus', () => {
	const SCOPED = {
		assistant: { lince_files_roots: ['/vieja'], web_allowed_hosts: ['vieja.com'] },
	};
	const WITH_UNSUPPORTED: AssistantMessages = {
		...MESSAGES,
		errorScopeUnsupported: () => 'no disponible: actualizá vasak-assistant',
	};
	const withScope = (scope: Partial<AssistantScope>): Partial<AssistantDeps> => ({
		getScope: async () => ({
			shareMemory: false,
			shareMail: false,
			shareCalendar: false,
			shareContacts: false,
			shareFiles: false,
			shareLogs: false,
			logsAllowSystem: false,
			shareStatus: false,
			shareDiagnostics: false,
			logsAllowedUnits: [],
			filesRoots: [],
			webAllowedHosts: [],
			...scope,
		}),
	});

	/** Como `withScope`, pero lo guardado por `setScope` es lo que el demonio devuelve después: así se ve el estado mostrado. */
	const withPersistedScope = (f: ReturnType<typeof fake>, initial: Partial<AssistantScope>) => {
		const read = withScope(initial).getScope as () => Promise<AssistantScope>;
		let state: AssistantScope | undefined;
		const setScope = f.deps.setScope;
		f.deps.getScope = async () => structuredClone(state ?? (await read()));
		f.deps.setScope = async (next) => {
			state = structuredClone(next);
			return setScope(next);
		};
	};

	test('el alcance leído del demonio pisa las listas de vasak.conf', async () => {
		const f = fake(
			SCOPED,
			ACTIVE,
			withScope({ filesRoots: ['/nueva'], webAllowedHosts: ['n.org'] })
		);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.config.value.filesRoots).toEqual(['/nueva']);
		expect(s.config.value.webAllowedHosts).toEqual(['n.org']);
	});

	test('los siete datos compartidos salen de lo que guarda el demonio', async () => {
		const f = fake({}, ACTIVE, withScope({ shareMail: true, shareFiles: true }));
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.sharing.value).toEqual({
			shareMemory: false,
			shareMail: true,
			shareCalendar: false,
			shareContacts: false,
			shareFiles: true,
			shareLogs: false,
			shareStatus: false,
			shareDiagnostics: false,
		});
	});

	test.each([
		'shareMemory',
		'shareMail',
		'shareCalendar',
		'shareContacts',
		'shareFiles',
		'shareLogs',
		'shareStatus',
		'shareDiagnostics',
	] as const)(
		'encender %s llama a setScope con ese campo y conserva el resto del alcance',
		async (key) => {
			const f = fake(
				{},
				ACTIVE,
				withScope({
					filesRoots: ['/a'],
					webAllowedHosts: ['a.com'],
					shareContacts: key !== 'shareContacts',
				})
			);
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			f.log.length = 0;
			await s.saveSharing(key, true);
			const expected = {
				shareMemory: false,
				shareMail: false,
				shareCalendar: false,
				shareContacts: key !== 'shareContacts',
				shareFiles: false,
				shareLogs: false,
				logsAllowSystem: false,
				shareStatus: false,
				shareDiagnostics: false,
				logsAllowedUnits: [],
				filesRoots: ['/a'],
				webAllowedHosts: ['a.com'],
				[key]: true,
			};
			expect(f.scopeCalls).toEqual([expected]);
			expect(f.log).not.toContain('write');
			expect(f.log).toContain('restart');
		}
	);

	test('el estado del sistema se carga del alcance y se enciende sin pisar el resto', async () => {
		const f = fake({}, ACTIVE);
		withPersistedScope(f, { shareStatus: true, logsAllowSystem: true });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.sharing.value.shareStatus).toBe(true);
		await s.saveSharing('shareStatus', false);
		expect(s.sharing.value.shareStatus).toBe(false);
		expect(f.scopeCalls[0].shareStatus).toBe(false);
		expect(f.scopeCalls[0].logsAllowSystem).toBe(true);
	});

	test('el diagnóstico del sistema se carga del alcance y se apaga sin pisar el estado ni el resto', async () => {
		const f = fake({}, ACTIVE);
		withPersistedScope(f, { shareDiagnostics: true, shareStatus: false, logsAllowSystem: true });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.sharing.value.shareDiagnostics).toBe(true);
		expect(s.sharing.value.shareStatus).toBe(false);
		await s.saveSharing('shareDiagnostics', false);
		expect(s.sharing.value.shareDiagnostics).toBe(false);
		expect(f.scopeCalls[0].shareDiagnostics).toBe(false);
		expect(f.scopeCalls[0].shareStatus).toBe(false);
		expect(f.scopeCalls[0].logsAllowSystem).toBe(true);
	});

	test('apagar un dato compartido también se guarda por setScope', async () => {
		const f = fake({}, ACTIVE, withScope({ shareMail: true }));
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.saveSharing('shareMail', false);
		expect(f.scopeCalls[0].shareMail).toBe(false);
	});

	test('sin leer el alcance (servicio apagado) los interruptores no guardan nada', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.scope.value).toBeUndefined();
		await s.saveSharing('shareMail', true);
		expect(f.scopeCalls).toEqual([]);
	});

	test('agregar una carpeta conserva lo compartido y los sitios en el mismo setScope', async () => {
		const f = fake({}, ACTIVE, {
			...withScope({ shareMail: true, webAllowedHosts: ['a.com'] }),
			pickFolder: async () => '/b',
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.addFilesRoot();
		expect(f.scopeCalls).toEqual([
			{
				shareMemory: false,
				shareMail: true,
				shareCalendar: false,
				shareContacts: false,
				shareFiles: false,
				shareLogs: false,
				logsAllowSystem: false,
				shareStatus: false,
				shareDiagnostics: false,
				logsAllowedUnits: [],
				filesRoots: ['/b'],
				webAllowedHosts: ['a.com'],
			},
		]);
		expect(f.log).not.toContain('write');
	});

	test('un rechazo del demonio queda como error y no cae a vasak.conf', async () => {
		const f = fake({}, ACTIVE, {
			setScope: async () => {
				throw new Error('ruta inválida');
			},
			pickFolder: async () => '/b',
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.addFilesRoot();
		expect(s.error.value).toContain('ruta inválida');
		expect(f.log).not.toContain('write');
	});

	test('guardar el nombre no pisa carpetas ni sitios del demonio con los de vasak.conf', async () => {
		// `vasak.conf` no tiene el alcance: lo único que lo sabe es el demonio.
		const f = fake({}, ACTIVE, {
			...withScope({ filesRoots: ['/A', '/B'], webAllowedHosts: ['a.com', 'b.org'] }),
			pickFolder: async () => '/C',
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.nameDraft.value = 'Ada';
		await s.saveName();
		expect(s.config.value.filesRoots).toEqual(['/A', '/B']);
		expect(s.config.value.webAllowedHosts).toEqual(['a.com', 'b.org']);
		await s.addFilesRoot();
		await s.addWebHost('c.net');
		expect(f.scopeCalls[0].filesRoots).toEqual(['/A', '/B', '/C']);
		expect(f.scopeCalls[0].webAllowedHosts).toEqual(['a.com', 'b.org']);
		expect(f.scopeCalls[1].webAllowedHosts).toEqual(['a.com', 'b.org', 'c.net']);
	});

	describe('alcance de los logs', () => {
		const LOGS = {
			shareLogs: true,
			logsAllowSystem: true,
			shareStatus: false,
			shareDiagnostics: false,
			logsAllowedUnits: ['a.service', 'user@1000.service'],
		};

		test('loadScope carga shareLogs en sharing y los otros dos campos en sus refs', async () => {
			const f = fake({}, ACTIVE, withScope(LOGS));
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			expect(s.sharing.value.shareLogs).toBe(true);
			expect(s.logsAllowSystem.value).toBe(true);
			expect(s.logsAllowedUnits.value).toEqual(['a.service', 'user@1000.service']);
		});

		test('apagados por omisión: nada de logs del sistema ni unidades', async () => {
			const f = fake({}, ACTIVE, withScope({}));
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			expect(s.sharing.value.shareLogs).toBe(false);
			expect(s.logsAllowSystem.value).toBe(false);
			expect(s.logsAllowedUnits.value).toEqual([]);
		});

		test('saveLogsAllowSystem(true) guarda por setScope conservando el resto y no toca vasak.conf', async () => {
			const f = fake(
				{},
				ACTIVE,
				withScope({
					shareMail: true,
					shareLogs: true,
					logsAllowedUnits: ['a.service'],
					filesRoots: ['/a'],
					webAllowedHosts: ['a.com'],
				})
			);
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			f.log.length = 0;
			await s.saveLogsAllowSystem(true);
			expect(f.scopeCalls).toEqual([
				{
					shareMemory: false,
					shareMail: true,
					shareCalendar: false,
					shareContacts: false,
					shareFiles: false,
					shareLogs: true,
					logsAllowSystem: true,
					shareStatus: false,
					shareDiagnostics: false,
					logsAllowedUnits: ['a.service'],
					filesRoots: ['/a'],
					webAllowedHosts: ['a.com'],
				},
			]);
			expect(f.log).not.toContain('write');
			expect(f.log).toContain('restart');
		});

		test('saveLogsAllowSystem no hace nada sin alcance leído (servicio apagado)', async () => {
			const f = fake({}, INACTIVE);
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			expect(s.scope.value).toBeUndefined();
			await s.saveLogsAllowSystem(true);
			expect(f.scopeCalls).toEqual([]);
		});

		test('saveLogsAllowSystem no hace nada con un demonio viejo (alcance nulo)', async () => {
			const f = fake(SCOPED, ACTIVE, OLD_DAEMON);
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			expect(s.scope.value).toBeNull();
			f.log.length = 0;
			await s.saveLogsAllowSystem(true);
			expect(f.scopeCalls).toEqual([]);
			expect(f.log).not.toContain('write');
		});

		test('addLogUnit normaliza, guarda por setScope, vacía el borrador y no duplica', async () => {
			const f = fake({}, ACTIVE, withScope({ logsAllowedUnits: ['a.service'] }));
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			s.logUnitDraft.value = '  b.service  ';
			await s.addLogUnit();
			expect(f.scopeCalls).toHaveLength(1);
			expect(f.scopeCalls[0].logsAllowedUnits).toEqual(['a.service', 'b.service']);
			expect(s.logUnitDraft.value).toBe('');
			await s.addLogUnit('a.service');
			expect(f.scopeCalls).toHaveLength(1);
			expect(f.log).not.toContain('write');
		});

		test('addLogUnit rechaza una unidad inválida o vacía sin guardar nada', async () => {
			const f = fake({}, ACTIVE, withScope({}));
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			await s.addLogUnit('foo bar.service');
			await s.addLogUnit('   ');
			expect(f.scopeCalls).toEqual([]);
		});

		test('removeLogUnit saca sólo esa unidad y la guarda por setScope', async () => {
			const f = fake({}, ACTIVE, withScope({ logsAllowedUnits: ['a.service', 'b.service'] }));
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			await s.removeLogUnit('a.service');
			expect(f.scopeCalls[0].logsAllowedUnits).toEqual(['b.service']);
		});

		test('con un demonio viejo, tocar las unidades avisa «no disponible» y no escribe vasak.conf', async () => {
			const f = fake(SCOPED, ACTIVE, OLD_DAEMON);
			const s = useAssistantSettings(WITH_UNSUPPORTED, f.deps);
			await s.refresh();
			f.log.length = 0;
			await s.addLogUnit('a.service');
			expect(s.error.value).toContain('no disponible: actualizá vasak-assistant');
			expect(f.log).not.toContain('write');
			expect(s.logsAllowedUnits.value).toEqual([]);
		});

		test('si setScope responde false tras leer el alcance, el campo de logs avisa «no disponible»', async () => {
			const f = fake({}, ACTIVE, { ...withScope({}), setScope: async () => false });
			const s = useAssistantSettings(WITH_UNSUPPORTED, f.deps);
			await s.refresh();
			await s.saveLogsAllowSystem(true);
			expect(s.error.value).toContain('no disponible: actualizá vasak-assistant');
			expect(f.log).not.toContain('write');
		});
	});

	describe('con un demonio viejo (sin GetScope ni SetScope)', () => {
		test('getScope nulo deja el estado en modo viejo y las listas de vasak.conf', async () => {
			const f = fake(SCOPED, ACTIVE, OLD_DAEMON);
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			expect(s.scope.value).toBeNull();
			expect(s.sharing.value).toEqual({
				shareMemory: false,
				shareMail: false,
				shareCalendar: false,
				shareContacts: false,
				shareFiles: false,
				shareLogs: false,
				shareStatus: false,
				shareDiagnostics: false,
			});
			expect(s.config.value.filesRoots).toEqual(['/vieja']);
			expect(s.config.value.webAllowedHosts).toEqual(['vieja.com']);
		});

		test('si getScope falla queda sin leer, no en modo viejo', async () => {
			const f = fake({}, ACTIVE, {
				getScope: async () => {
					throw new Error('bus caído');
				},
			});
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			expect(s.scope.value).toBeUndefined();
		});

		test('agregar una carpeta cae a vasak.conf y reinicia', async () => {
			const f = fake(SCOPED, ACTIVE, { ...OLD_DAEMON, pickFolder: async () => '/b' });
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			f.log.length = 0;
			await s.addFilesRoot();
			const section = f.file().assistant as Record<string, unknown>;
			expect(section.lince_files_roots).toEqual(['/vieja', '/b']);
			expect(f.log.indexOf('write')).toBeLessThan(f.log.indexOf('restart'));
			expect(s.successMessage.value).toBe('guardado');
		});

		test('agregar un sitio cae a vasak.conf, normalizado y sin duplicar', async () => {
			const f = fake(SCOPED, ACTIVE, OLD_DAEMON);
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			await s.addWebHost('HTTPS://Es.Wikipedia.org/x');
			await s.addWebHost('https://VIEJA.com');
			const section = f.file().assistant as Record<string, unknown>;
			expect(section.web_allowed_hosts).toEqual(['vieja.com', 'es.wikipedia.org']);
		});

		test('los datos compartidos avisan «no disponible» y no escriben nada', async () => {
			const f = fake(SCOPED, ACTIVE, OLD_DAEMON);
			const s = useAssistantSettings(WITH_UNSUPPORTED, f.deps);
			await s.refresh();
			// En modo viejo el estado es `null`: los interruptores se deshabilitan en la vista,
			// pero la función no debe escribir aunque se la llame igual.
			f.log.length = 0;
			await s.saveSharing('shareMail', true);
			expect(s.error.value).toContain('no disponible: actualizá vasak-assistant');
			expect(f.log).not.toContain('write');
			expect(s.sharing.value.shareMail).toBe(false);
		});
	});
});

describe('useAssistantSettings: método de autenticación al guardar', () => {
	test('un proveedor con clave (OpenAI, Gemini) se guarda con api_key', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(f.authMethods).toEqual(['api_key']);
	});

	test('Ollama también se guarda con api_key', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('ollama'));
		expect(f.authMethods).toEqual(['api_key']);
	});

	test('saveModel con Anthropic guarda oauth y con OpenAI api_key', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.draft.value = {
			backend: 'anthropic',
			url: 'https://api.anthropic.com/v1',
			model: 'claude-x',
			remote: true,
		};
		await s.saveModel();
		s.draft.value = {
			backend: 'openai',
			url: 'https://api.ejemplo.com/v1',
			model: 'gpt-x',
			remote: true,
		};
		await s.saveModel();
		expect(f.authMethods).toEqual(['oauth', 'api_key']);
	});

	const ANTHROPIC_FILE = {
		assistant: {
			backend: 'anthropic',
			url: 'https://api.anthropic.com/v1',
			model: 'claude-viejo',
			allow_remote: true,
		},
	};
	const anthropicStored = (authMethod: string): AssistantProvider => ({
		backend: 'anthropic',
		url: 'https://api.anthropic.com/v1',
		model: 'claude-viejo',
		allowRemote: true,
		authMethod,
	});
	const withStored = (authMethod: string) =>
		fake(ANTHROPIC_FILE, ACTIVE, {
			getProvider: async () => anthropicStored(authMethod),
			models: async () => ['claude-viejo', 'claude-nuevo'],
		});

	test('selectModel conserva oauth si Anthropic estaba guardado con oauth', async () => {
		const f = withStored('oauth');
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.modelChoice.value = 'claude-nuevo';
		await s.selectModel();
		expect(f.authMethods).toEqual(['oauth']);
	});

	test('selectModel no reescribe a oauth un Anthropic guardado con api_key', async () => {
		const f = withStored('api_key');
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.modelChoice.value = 'claude-nuevo';
		await s.selectModel();
		expect(f.authMethods).toEqual(['api_key']);
	});

	test('saveModel no reescribe a oauth un Anthropic guardado con api_key', async () => {
		const f = withStored('api_key');
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.draft.value = { ...s.draft.value, model: 'claude-nuevo' };
		await s.saveModel();
		expect(f.authMethods).toEqual(['api_key']);
	});

	test('saveModel conserva oauth si estaba guardado con oauth', async () => {
		const f = withStored('oauth');
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.draft.value = { ...s.draft.value, model: 'claude-nuevo' };
		await s.saveModel();
		expect(f.authMethods).toEqual(['oauth']);
	});

	test('sin método guardado (demonio viejo) y el mismo backend cae al derivado del backend', async () => {
		const f = withStored('');
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.modelChoice.value = 'claude-nuevo';
		await s.selectModel();
		expect(f.authMethods).toEqual(['oauth']);
	});

	test('si el backend cambia, el método guardado no se arrastra: sale el del backend nuevo', async () => {
		const f = withStored('oauth');
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		s.draft.value = {
			backend: 'openai',
			url: 'https://api.ejemplo.com/v1',
			model: 'gpt-x',
			remote: true,
		};
		await s.saveModel();
		expect(f.authMethods).toEqual(['api_key']);
	});

	test('un preset elige su método aunque haya otro guardado para el mismo backend', async () => {
		const f = withStored('api_key');
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('anthropic'));
		expect(f.authMethods).toEqual(['oauth']);
	});

	test('un preset con clave guarda api_key aunque lo guardado fuera oauth', async () => {
		const f = withStored('oauth');
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(f.authMethods).toEqual(['api_key']);
	});
});

describe('useAssistantSettings: login web de Claude', () => {
	test('el preset de Anthropic no pide ni guarda clave, guarda el proveedor con oauth y después abre el login', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset(preset('anthropic'));
		const saved = f.log.findIndex((c) => c.startsWith('setProvider:anthropic|'));
		const login = f.log.indexOf('providerLogin');
		expect(saved).toBeGreaterThanOrEqual(0);
		// Ni la consulta ni el guardado de la clave: nada de `hasKey`/`setKey` antes de guardar.
		expect(f.log.slice(0, saved).some((c) => /^(hasKey|setKey)/.test(c))).toBe(false);
		expect(f.log.some((c) => c.startsWith('setKey'))).toBe(false);
		expect(login).toBeGreaterThan(saved);
		expect(f.authMethods).toEqual(['oauth']);
		expect(s.error.value).toBe('');
		expect(s.confirmingRestart.value).toBe(true);
		expect(s.loggingIn.value).toBe(false);
	});

	test('una clave pasada de más con un preset de login web no cambia el método ni impide el login', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.log.length = 0;
		await s.selectPreset(preset('anthropic'), 'sk-no-va');
		expect(f.authMethods).toEqual(['oauth']);
		expect(f.log).toContain('providerLogin');
	});

	test('tras el login bien hecho vuelve a preguntar por la sesión', async () => {
		let hay = false;
		const f = fake({}, ACTIVE, {
			hasSession: async () => hay,
			providerLogin: async () => {
				hay = true;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.hasSession.value).toBe(false);
		await s.selectPreset(preset('anthropic'));
		expect(s.hasSession.value).toBe(true);
	});

	test('loggingIn está en true mientras el navegador espera y vuelve a false al terminar', async () => {
		let soltar: () => void = () => {};
		const f = fake({}, ACTIVE, {
			providerLogin: () =>
				new Promise<void>((resolve) => {
					soltar = resolve;
				}),
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		const pending = s.selectPreset(preset('anthropic'));
		while (!s.loggingIn.value) await Promise.resolve();
		expect(s.loggingIn.value).toBe(true);
		soltar();
		await pending;
		expect(s.loggingIn.value).toBe(false);
	});

	test('si el login rechaza queda el error, no se lanza y loggingIn vuelve a false', async () => {
		const f = fake({}, ACTIVE, {
			providerLogin: async () => {
				throw 'El login web no se completó.';
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('anthropic'));
		expect(s.error.value).toContain('El login web no se completó.');
		expect(s.loggingIn.value).toBe(false);
		expect(s.busy.value).toBe(false);
	});

	test('con errorLogin definido el fallo del login usa ese mensaje', async () => {
		const f = fake({}, ACTIVE, {
			providerLogin: async () => {
				throw 'x';
			},
		});
		const s = useAssistantSettings({ ...MESSAGES, errorLogin: (r) => `login: ${r}` }, f.deps);
		await s.refresh();
		await s.selectPreset(preset('anthropic'));
		expect(s.error.value).toBe('login: x');
	});

	test('si setProvider falla no se llama al login', async () => {
		const f = fake({}, ACTIVE, {
			setProvider: async () => {
				throw 'rechazado';
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('anthropic'));
		expect(f.log).not.toContain('providerLogin');
		expect(s.error.value).toContain('rechazado');
		expect(s.restartPending.value).toBe(false);
	});

	test('un preset con clave nunca abre el login', async () => {
		const f = fake({}, ACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('groq'), 'gsk-clave');
		expect(f.log).not.toContain('providerLogin');
	});

	test('con la unidad apagada o un demonio viejo el preset de Anthropic no hace nada', async () => {
		const apagado = fake({}, INACTIVE);
		const a = useAssistantSettings(MESSAGES, apagado.deps);
		await a.refresh();
		await a.selectPreset(preset('anthropic'));
		expect(apagado.log).not.toContain('providerLogin');
		expect(apagado.authMethods).toEqual([]);

		const viejo = fake({}, ACTIVE, { getProvider: async () => null });
		const v = useAssistantSettings(MESSAGES, viejo.deps);
		await v.refresh();
		await v.selectPreset(preset('anthropic'));
		expect(viejo.log).not.toContain('providerLogin');
		expect(viejo.authMethods).toEqual([]);
	});
});

describe('useAssistantSettings: login web, casos de borde', () => {
	test('con un demonio viejo (hasSession null) el preset de Anthropic guarda pero no abre el login', async () => {
		let llamadas = 0;
		const f = fake({}, ACTIVE, {
			hasSession: async () => null,
			providerLogin: async () => {
				llamadas++;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('anthropic'));
		expect(f.authMethods).toEqual(['oauth']);
		expect(llamadas).toBe(0);
		expect(s.loggingIn.value).toBe(false);
	});

	test('tras el login se vuelve a pedir la lista viva de modelos', async () => {
		let logueado = false;
		const f = fake({}, ACTIVE, {
			models: async () => (logueado ? ['claude-a', 'claude-b'] : []),
			providerLogin: async () => {
				logueado = true;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('anthropic'));
		expect(s.models.value).toEqual(['claude-a', 'claude-b']);
	});

	test('si pedir los modelos falla tras el login queda la lista anterior', async () => {
		let pedidos = 0;
		const f = fake({}, ACTIVE, {
			models: async () => {
				pedidos++;
				if (pedidos > 2) throw new Error('sin bus');
				return ['claude-a'];
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.selectPreset(preset('anthropic'));
		expect(s.models.value).toEqual(['claude-a']);
		expect(s.error.value).toBe('');
	});
});

describe('useAssistantSettings: loginProvider', () => {
	const conAnthropic = {
		assistant: {
			backend: 'anthropic',
			url: 'https://api.anthropic.com/v1',
			model: 'claude-x',
			allow_remote: true,
		},
	};

	test('lanza el login y refresca la sesión', async () => {
		let hay = false;
		let llamadas = 0;
		const f = fake(conAnthropic, ACTIVE, {
			hasSession: async () => hay,
			providerLogin: async () => {
				llamadas++;
				hay = true;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.loginProvider();
		expect(llamadas).toBe(1);
		expect(s.hasSession.value).toBe(true);
		expect(s.busy.value).toBe(false);
		expect(s.loggingIn.value).toBe(false);
	});

	test('con la unidad inactiva no hace nada', async () => {
		const f = fake(conAnthropic, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.loginProvider();
		expect(f.log).not.toContain('providerLogin');
	});

	test('con un demonio viejo (proveedor null) no hace nada', async () => {
		const f = fake(conAnthropic, ACTIVE, { getProvider: async () => null });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.loginProvider();
		expect(f.log).not.toContain('providerLogin');
	});

	test('con otra acción ocupada (busy) no lanza el login', async () => {
		let llamadas = 0;
		let soltar: () => void = () => {};
		const f = fake(conAnthropic, ACTIVE, {
			setEnabled: (enabled) =>
				new Promise((resolve) => {
					soltar = () => resolve({ ...ACTIVE, enabled, active: enabled });
				}),
			providerLogin: async () => {
				llamadas++;
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		const apagando = s.toggleService(false);
		while (!s.busy.value) await Promise.resolve();
		await s.loginProvider();
		expect(llamadas).toBe(0);
		soltar();
		await apagando;
	});

	test('con un login en curso no lanza otro', async () => {
		let llamadas = 0;
		let soltar: () => void = () => {};
		const f = fake(conAnthropic, ACTIVE, {
			providerLogin: () => {
				llamadas++;
				return new Promise<void>((resolve) => {
					soltar = resolve;
				});
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		const primero = s.loginProvider();
		while (!s.loggingIn.value) await Promise.resolve();
		await s.loginProvider();
		expect(llamadas).toBe(1);
		soltar();
		await primero;
		expect(s.loggingIn.value).toBe(false);
	});

	test('si el login falla deja el error tal cual y no refresca la sesión', async () => {
		const f = fake(conAnthropic, ACTIVE, {
			providerLogin: async () => {
				throw 'El login web no está disponible: falta la CLI de Claude (ant).';
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		f.sessionCalls.length = 0;
		await s.loginProvider();
		expect(s.error.value).toContain('falta la CLI de Claude');
		expect(f.sessionCalls).toEqual([]);
		expect(s.loggingIn.value).toBe(false);
	});

	test('si no se puede preguntar por la sesión después del login queda «no disponible», no «sin sesión»', async () => {
		let primera = true;
		const f = fake(conAnthropic, ACTIVE, {
			hasSession: async () => {
				if (primera) {
					primera = false;
					return false;
				}
				throw new Error('bus caído');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		await s.loginProvider();
		expect(s.hasSession.value).toBeNull();
	});
});

describe('useAssistantSettings: estado de la sesión de login web', () => {
	test('refresh deja hasSession en true o false según contesta el demonio', async () => {
		for (const respuesta of [true, false]) {
			const f = fake({}, ACTIVE, { hasSession: async () => respuesta });
			const s = useAssistantSettings(MESSAGES, f.deps);
			await s.refresh();
			expect(s.hasSession.value).toBe(respuesta);
		}
	});

	test('un demonio sin HasProviderSession (null) queda en null', async () => {
		const f = fake({}, ACTIVE, { hasSession: async () => null });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.hasSession.value).toBeNull();
	});

	test('si la consulta rechaza queda en null y no rompe lo demás', async () => {
		const f = fake({}, ACTIVE, {
			hasSession: async () => {
				throw new Error('sin bus');
			},
		});
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.hasSession.value).toBeNull();
		expect(s.status.value).toEqual(STATUS);
		expect(s.error.value).toBe('');
	});

	test('con la unidad inactiva no se pregunta y queda sin preguntar', async () => {
		const f = fake({}, INACTIVE);
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(f.sessionCalls).toEqual([]);
		expect(s.hasSession.value).toBeUndefined();
	});

	test('al apagar el servicio se limpia la sesión', async () => {
		const f = fake({}, ACTIVE, { hasSession: async () => true });
		const s = useAssistantSettings(MESSAGES, f.deps);
		await s.refresh();
		expect(s.hasSession.value).toBe(true);
		await s.toggleService(false);
		expect(s.hasSession.value).toBeUndefined();
	});
});
