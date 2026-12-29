/** Los `invoke` de la pantalla del asistente: comando y argumentos exactos. */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
	assistantCapabilities,
	assistantHasProviderKey,
	assistantHasProviderSession,
	assistantMemoryStatus,
	assistantModels,
	assistantProviderLogin,
	assistantStatus,
	assistantUnitState,
	clearAssistantMemory,
	getAssistantScope,
	restartAssistantService,
	setAssistantMemoryEnabled,
	setAssistantProvider,
	setAssistantProviderKey,
	setAssistantScope,
	setAssistantServiceEnabled,
} from '../src/services/assistant.service';
import { type FakeBackend, fakeBackend } from './screen-time-backend';

let backend: FakeBackend;
beforeEach(() => {
	backend = fakeBackend({});
});
afterEach(() => backend.restore());

describe('assistant.service', () => {
	test('cada función llama a su comando con los argumentos que el comando espera', async () => {
		await assistantUnitState();
		await setAssistantServiceEnabled(true);
		await restartAssistantService();
		await assistantStatus();
		await assistantCapabilities();
		await assistantModels();
		await assistantHasProviderKey('https://api.ejemplo.com/v1');
		await setAssistantProviderKey('https://api.ejemplo.com/v1', 'sk-x');
		await assistantMemoryStatus();
		await setAssistantMemoryEnabled(false);
		await clearAssistantMemory();

		expect(backend.calls).toEqual([
			{ command: 'assistant_unit_state', args: undefined },
			{ command: 'set_assistant_service_enabled', args: { enabled: true } },
			{ command: 'restart_assistant_service', args: undefined },
			{ command: 'assistant_status', args: undefined },
			{ command: 'assistant_capabilities', args: undefined },
			{ command: 'assistant_models', args: undefined },
			{ command: 'assistant_has_provider_key', args: { url: 'https://api.ejemplo.com/v1' } },
			{
				command: 'set_assistant_provider_key',
				args: { url: 'https://api.ejemplo.com/v1', key: 'sk-x' },
			},
			{ command: 'assistant_memory_status', args: undefined },
			{ command: 'set_assistant_memory_enabled', args: { enabled: false } },
			{ command: 'clear_assistant_memory', args: undefined },
		]);
	});

	test('el proveedor se guarda con el authMethod como quinto argumento y el login va a su comando', async () => {
		await setAssistantProvider(
			'anthropic',
			'https://api.anthropic.com/v1',
			'claude-x',
			true,
			'oauth'
		);
		await assistantHasProviderSession();
		await assistantProviderLogin();
		expect(backend.calls).toEqual([
			{
				command: 'set_assistant_provider',
				args: {
					backend: 'anthropic',
					url: 'https://api.anthropic.com/v1',
					model: 'claude-x',
					allowRemote: true,
					authMethod: 'oauth',
				},
			},
			{ command: 'assistant_has_provider_session', args: undefined },
			{ command: 'assistant_provider_login', args: undefined },
		]);
	});

	test('la sesión devuelve null si el demonio es viejo y el login rechaza con el motivo', async () => {
		backend.handlers.assistant_has_provider_session = () => null;
		backend.handlers.assistant_provider_login = () => {
			throw new Error('El login web no se completó.');
		};
		expect(await assistantHasProviderSession()).toBeNull();
		await expect(assistantProviderLogin()).rejects.toThrow('no se completó');
	});

	test('devuelve lo que contesta el comando', async () => {
		backend.handlers.assistant_models = () => ['a', 'b'];
		backend.handlers.assistant_has_provider_key = () => null;
		expect(await assistantModels()).toEqual(['a', 'b']);
		expect(await assistantHasProviderKey('http://x')).toBeNull();
	});

	test('un comando que falla rechaza la promesa', async () => {
		backend.handlers.assistant_status = () => {
			throw new Error('El asistente no está en ejecución.');
		};
		await expect(assistantStatus()).rejects.toThrow('no está en ejecución');
	});
});

describe('assistant.service: alcance fino', () => {
	const SCOPE = {
		shareMemory: true,
		shareMail: false,
		shareCalendar: false,
		shareContacts: true,
		shareFiles: false,
		shareLogs: true,
		logsAllowSystem: true,
		shareStatus: true,
		shareDiagnostics: false,
		logsAllowedUnits: ['a.service'],
		filesRoots: ['/a'],
		webAllowedHosts: ['a.com'],
	};

	test('el alcance se guarda con `set_assistant_scope` y se lee con `get_assistant_scope`', async () => {
		await setAssistantScope(SCOPE);
		await getAssistantScope();
		expect(backend.calls).toEqual([
			{ command: 'set_assistant_scope', args: { scope: SCOPE } },
			{ command: 'get_assistant_scope', args: undefined },
		]);
	});

	test('el alcance de logs viaja entero a `set_assistant_scope` y vuelve de `get_assistant_scope`', async () => {
		backend.handlers.get_assistant_scope = () => SCOPE;
		await setAssistantScope(SCOPE);
		const sent = backend.calls[0].args as { scope: typeof SCOPE };
		expect(sent.scope.shareLogs).toBe(true);
		expect(sent.scope.logsAllowSystem).toBe(true);
		expect(sent.scope.logsAllowedUnits).toEqual(['a.service']);
		expect(await getAssistantScope()).toEqual(SCOPE);
	});

	test('`shareStatus` viaja a `set_assistant_scope` y vuelve de `get_assistant_scope`', async () => {
		backend.handlers.get_assistant_scope = () => SCOPE;
		await setAssistantScope({ ...SCOPE, shareStatus: false });
		const sent = backend.calls[0].args as { scope: typeof SCOPE };
		expect(sent.scope.shareStatus).toBe(false);
		expect((await getAssistantScope())?.shareStatus).toBe(true);
	});

	test('`shareDiagnostics` viaja a `set_assistant_scope` y vuelve de `get_assistant_scope` sin tocar `shareStatus`', async () => {
		backend.handlers.get_assistant_scope = () => ({
			...SCOPE,
			shareStatus: false,
			shareDiagnostics: true,
		});
		await setAssistantScope({ ...SCOPE, shareStatus: false, shareDiagnostics: true });
		const sent = backend.calls[0].args as { scope: typeof SCOPE };
		expect(sent.scope.shareDiagnostics).toBe(true);
		expect(sent.scope.shareStatus).toBe(false);
		const back = await getAssistantScope();
		expect(back?.shareDiagnostics).toBe(true);
		expect(back?.shareStatus).toBe(false);
	});

	test('`false` de guardar y `null` de leer pasan tal cual (demonio viejo)', async () => {
		backend.handlers.set_assistant_scope = () => false;
		backend.handlers.get_assistant_scope = () => null;
		expect(await setAssistantScope(SCOPE)).toBe(false);
		expect(await getAssistantScope()).toBeNull();
	});

	test('un rechazo del demonio rechaza la promesa y no se disfraza de demonio viejo', async () => {
		backend.handlers.set_assistant_scope = () => {
			throw new Error('args inválidos');
		};
		await expect(setAssistantScope(SCOPE)).rejects.toThrow('args inválidos');
	});
});
