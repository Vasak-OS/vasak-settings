/**
 * La pantalla «Asistente» montada: lo que se ve según lo que contestan el
 * servicio y `vasak.conf`. Mismo doble de Tauri que `screen-time-view.test.ts`.
 */

import { afterEach, describe, expect, type Mock, spyOn, test } from 'bun:test';
import * as plugin from '@vasakgroup/plugin-config-manager';
import * as i18n from '@vasakgroup/tauri-plugin-i18n';
import { SearchSelect } from '@vasakgroup/vue-libvasak';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type {
	AssistantMemoryStatus,
	AssistantScope,
	AssistantStatus,
	AssistantUnitState,
} from '../src/services/assistant.service';
import AssistantView from '../src/views/AssistantView.vue';
import { type FakeBackend, fakeBackend, textsOf } from './screen-time-backend';

const ACTIVE: AssistantUnitState = { installed: true, enabled: true, active: true, masked: false };

const MEMORY: AssistantMemoryStatus = { enabled: false, available: true, reason: '', bytes: 0 };

const status = (local: boolean, host: string): AssistantStatus => ({
	backendAvailable: true,
	reason: '',
	model: { provider: local ? 'ollama' : 'openai', name: 'm', local, host },
	conversations: 0,
});

/** Un `t` que devuelve la plantilla en español (con su `{0}`), para probar el reemplazo. */
function withCatalog() {
	catalogSpy = spyOn(i18n, 'useI18n').mockImplementation(
		() =>
			({ t: (key: string) => textsOf(key)[1] ?? key }) as unknown as ReturnType<typeof i18n.useI18n>
	);
}

let scopeState: AssistantScope | null = null;

const scopeFrom = (saved: Record<string, unknown>): AssistantScope => ({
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
	filesRoots: Array.isArray(saved.lince_files_roots) ? (saved.lince_files_roots as string[]) : [],
	webAllowedHosts: Array.isArray(saved.web_allowed_hosts)
		? (saved.web_allowed_hosts as string[])
		: [],
});

let catalogSpy: Mock<typeof i18n.useI18n> | null = null;
let backend: FakeBackend;
let storeSpy: Mock<typeof plugin.useConfigStore>;
let view: VueWrapper | null = null;

afterEach(() => {
	// El diálogo se teletransporta al `body`: no se va con el desmontaje.
	for (const leftover of document.body.querySelectorAll('[role="dialog"]')) {
		leftover.parentElement?.remove();
	}
	catalogSpy?.mockRestore();
	catalogSpy = null;
	view?.unmount();
	view = null;
	backend.restore();
	storeSpy.mockRestore();
});

async function mountView(opts: {
	config?: Record<string, unknown>;
	unit?: AssistantUnitState;
	status?: AssistantStatus;
	/** `null`: demonio viejo sin memoria. */
	memory?: AssistantMemoryStatus | null;
	/** Hace que `assistant_memory_status` se rechace con este motivo. */
	memoryError?: string;
	/** Las decisiones de `vasak-permissions` del asistente, por recurso. */
	decisions?: Record<string, string>;
	/** Hace que `set_permission` se rechace (polkit) con este motivo. */
	setPermissionError?: string;
	/** Hace que `list_permissions` se rechace con este motivo. */
	decisionsError?: string;
	capabilities?: { domain: string; available: boolean; reason: string }[];
	/** El proveedor del demonio; por omisión lo que diga `config.assistant`. `null`: demonio viejo. */
	provider?: { backend: string; url: string; model: string; allowRemote: boolean } | null;
	/** El alcance del demonio; por omisión sale de `config.assistant`. `null`: demonio viejo (sin `GetScope`/`SetScope`). */
	scope?: AssistantScope | null;
}) {
	backend = fakeBackend(opts.config ?? {});
	const saved = (opts.config?.assistant ?? {}) as Record<string, unknown>;
	scopeState = opts.scope === undefined ? scopeFrom(saved) : opts.scope;
	const oldDaemon = scopeState === null;
	backend.handlers.get_assistant_scope = () => (oldDaemon ? null : structuredClone(scopeState));
	backend.handlers.set_assistant_scope = (args) => {
		if (oldDaemon) return false;
		scopeState = structuredClone(args?.scope) as AssistantScope;
		return true;
	};
	backend.handlers.assistant_unit_state = () => opts.unit ?? ACTIVE;
	backend.handlers.assistant_status = () => opts.status ?? status(true, '127.0.0.1');
	backend.handlers.assistant_capabilities = () =>
		opts.capabilities ?? [
			{ domain: 'mail', available: true, reason: '' },
			{ domain: 'memory', available: true, reason: '' },
		];
	const decisions = { ...(opts.decisions ?? {}) };
	backend.handlers.list_permissions = () => {
		if (opts.decisionsError) throw new Error(opts.decisionsError);
		return [
			{
				application: { binary_path: '/usr/bin/vasak-assistant' },
				asks: false,
				decisions,
			},
			// Otra aplicación con una decisión propia: no debe filtrarse al asistente.
			{
				application: { binary_path: '/usr/bin/otra-app' },
				asks: false,
				decisions: { 'store.email': 'allowed', files: 'allowed' },
			},
		];
	};
	backend.handlers.set_permission = (args) => {
		if (opts.setPermissionError) throw new Error(opts.setPermissionError);
		decisions[String(args?.resourceId)] = args?.allowed ? 'allowed' : 'denied';
	};
	backend.handlers.get_assistant_provider = () => {
		if (opts.provider !== undefined) return opts.provider;
		const saved = (opts.config?.assistant ?? {}) as Record<string, unknown>;
		return {
			backend: typeof saved.backend === 'string' ? saved.backend : 'ollama',
			url: typeof saved.url === 'string' ? saved.url : 'http://127.0.0.1:11434',
			model: typeof saved.model === 'string' ? saved.model : '',
			allowRemote: saved.allow_remote === true,
		};
	};
	backend.handlers.assistant_models = () => ['llama3'];
	backend.handlers.assistant_has_provider_key = () => false;
	backend.handlers.assistant_memory_status = () => {
		if (opts.memoryError) throw new Error(opts.memoryError);
		return opts.memory === undefined ? MEMORY : opts.memory;
	};
	storeSpy = spyOn(plugin, 'useConfigStore').mockImplementation(
		() => ({ loadConfig: async () => {} }) as unknown as ReturnType<typeof plugin.useConfigStore>
	);
	view = mount(AssistantView, {
		attachTo: document.body,
		global: { stubs: { ThemeIcon: true, AppIcon: true } },
	});
	await flushPromises();
	return view;
}

/** Si el aviso de proveedor remoto está en pantalla, con el host puesto (la clave cruda si no hay catálogo). */
const noticeShown = (wrapper: VueWrapper, host: string) =>
	textsOf('views.assistant.remoteNotice').some((text) =>
		wrapper.text().includes(text.replace('{0}', () => host))
	);

describe('la pantalla del asistente', () => {
	test('el consentimiento: las cinco filas se pueden tocar', async () => {
		const wrapper = await mountView({});
		const switches = wrapper.findAll('[role="switch"]');
		// Servicio + cinco dominios + ocho datos compartidos + logs del sistema + memoria.
		expect(switches).toHaveLength(16);
		for (const row of switches.slice(1, 6)) {
			expect(row.attributes('disabled')).toBeUndefined();
		}
	});

	test('tocar «Web» concede el recurso web al asistente', async () => {
		const wrapper = await mountView({});
		await wrapper.findAll('[role="switch"]')[5].trigger('click');
		await flushPromises();
		const call = backend.calls.find((c) => c.command === 'set_permission');
		expect(call?.args).toEqual({
			binaryPath: '/usr/bin/vasak-assistant',
			resourceId: 'web',
			allowed: true,
		});
		expect(wrapper.findAll('[role="switch"]')[5].attributes('aria-checked')).toBe('true');
	});

	test('el interruptor de consentimiento refleja la decisión guardada', async () => {
		const wrapper = await mountView({
			decisions: { 'store.email': 'allowed', 'store.calendar': 'denied' },
		});
		const checked = wrapper.findAll('[role="switch"]').map((s) => s.attributes('aria-checked'));
		// mail, calendar, contacts, files, web
		expect(checked.slice(1, 6)).toEqual(['true', 'false', 'false', 'false', 'false']);
	});

	test('las decisiones de otra aplicación no encienden el consentimiento del asistente', async () => {
		const wrapper = await mountView({});
		const checked = wrapper.findAll('[role="switch"]').map((s) => s.attributes('aria-checked'));
		expect(checked.slice(1, 6)).toEqual(['false', 'false', 'false', 'false', 'false']);
	});

	test('tocar «Correo» concede store.email al asistente y el interruptor queda encendido', async () => {
		const wrapper = await mountView({});
		await wrapper.findAll('[role="switch"]')[1].trigger('click');
		await flushPromises();
		const call = backend.calls.find((c) => c.command === 'set_permission');
		expect(call?.args).toEqual({
			binaryPath: '/usr/bin/vasak-assistant',
			resourceId: 'store.email',
			allowed: true,
		});
		expect(wrapper.findAll('[role="switch"]')[1].attributes('aria-checked')).toBe('true');
	});

	test('tocar un dominio concedido lo revoca', async () => {
		const wrapper = await mountView({ decisions: { files: 'allowed' } });
		await wrapper.findAll('[role="switch"]')[4].trigger('click');
		await flushPromises();
		const call = backend.calls.find((c) => c.command === 'set_permission');
		expect(call?.args).toEqual({
			binaryPath: '/usr/bin/vasak-assistant',
			resourceId: 'files',
			allowed: false,
		});
		expect(wrapper.findAll('[role="switch"]')[4].attributes('aria-checked')).toBe('false');
	});

	test('el consentimiento se puede cambiar con el servicio apagado, sin hablarle al demonio', async () => {
		const wrapper = await mountView({ unit: { ...ACTIVE, active: false, enabled: false } });
		await wrapper.findAll('[role="switch"]')[1].trigger('click');
		await flushPromises();
		expect(backend.commands()).toContain('set_permission');
		expect(backend.commands()).not.toContain('assistant_capabilities');
	});

	test('concedido pero no disponible muestra el motivo del demonio', async () => {
		const wrapper = await mountView({
			decisions: { 'store.email': 'allowed' },
			capabilities: [{ domain: 'mail', available: false, reason: 'el modelo no usa herramientas' }],
		});
		expect(wrapper.text()).toContain('el modelo no usa herramientas');
	});

	test('concedido, no disponible y sin motivo muestra el aviso genérico', async () => {
		const wrapper = await mountView({
			decisions: { 'store.contacts': 'allowed' },
			capabilities: [],
		});
		expect(
			textsOf('views.assistant.consent.grantedUnavailable').some((t) => wrapper.text().includes(t))
		).toBe(true);
	});

	test('si la primera lectura falla los interruptores quedan bloqueados y se muestra el error', async () => {
		withCatalog();
		const wrapper = await mountView({ decisionsError: 'bus caído' });
		const template = textsOf('views.assistant.consent.readError')[1] ?? '';
		expect(wrapper.text()).toContain(template.replace('{0}', () => 'Error: bus caído'));
		for (const row of wrapper.findAll('[role="switch"]').slice(1, 6)) {
			expect(row.attributes('disabled')).toBeDefined();
		}
		// Desconocido no es «apagado»: la fila lo dice (las cuatro con recurso).
		const unknown = textsOf('views.assistant.consent.unknown');
		const count = unknown.map((t) => wrapper.text().split(t).length - 1).sort((x, y) => y - x)[0];
		expect(count).toBeGreaterThanOrEqual(4);
	});

	test('si una lectura posterior falla se conservan las decisiones y se avisa; una buena limpia el error', async () => {
		withCatalog();
		const wrapper = await mountView({ decisions: { files: 'allowed' } });
		const files = () => wrapper.findAll('[role="switch"]')[4];
		expect(files().attributes('aria-checked')).toBe('true');
		const good = backend.handlers.list_permissions;
		backend.handlers.list_permissions = () => {
			throw new Error('bus caído');
		};
		await wrapper.findAll('[role="switch"]')[1].trigger('click');
		await flushPromises();
		const template = textsOf('views.assistant.consent.readError')[1] ?? '';
		expect(wrapper.text()).toContain(template.replace('{0}', () => 'Error: bus caído'));
		expect(files().attributes('aria-checked')).toBe('true');
		expect(files().attributes('disabled')).toBeUndefined();

		backend.handlers.list_permissions = good;
		await wrapper.findAll('[role="switch"]')[1].trigger('click');
		await flushPromises();
		expect(wrapper.text()).not.toContain(template.replace('{0}', () => 'Error: bus caído'));
	});

	test('si polkit rechaza el cambio se muestra el error y el interruptor no queda encendido', async () => {
		withCatalog();
		const wrapper = await mountView({ setPermissionError: 'autenticación cancelada' });
		await wrapper.findAll('[role="switch"]')[1].trigger('click');
		await flushPromises();
		const template = textsOf('views.assistant.consent.error')[1] ?? '';
		expect(wrapper.text()).toContain(
			template.replace('{0}', () => 'Error: autenticación cancelada')
		);
		expect(wrapper.findAll('[role="switch"]')[1].attributes('aria-checked')).toBe('false');
	});

	test('el interruptor del servicio refleja la unidad y se puede tocar', async () => {
		const wrapper = await mountView({});
		const first = wrapper.findAll('[role="switch"]')[0];
		expect(first.attributes('aria-checked')).toBe('true');
		expect(first.attributes('disabled')).toBeUndefined();
	});

	test('no instalado: el interruptor del servicio no se puede tocar', async () => {
		for (const unit of [{ ...ACTIVE, installed: false, enabled: false, active: false }]) {
			const wrapper = await mountView({ unit });
			expect(wrapper.findAll('[role="switch"]')[0].attributes('disabled')).toBeDefined();
			view?.unmount();
			backend.restore();
			storeSpy.mockRestore();
		}
	});

	test('con la unidad enmascarada (apagada desde acá) el interruptor está habilitado y al encender pide encenderla', async () => {
		const masked = { installed: true, enabled: false, active: false, masked: true };
		const wrapper = await mountView({ unit: masked });
		backend.handlers.set_assistant_service_enabled = () => ACTIVE;
		const toggle = wrapper.findAll('[role="switch"]')[0];
		expect(toggle.attributes('aria-checked')).toBe('false');
		expect(toggle.attributes('disabled')).toBeUndefined();
		// Se ve apagado, no «No disponible».
		expect(
			textsOf('views.assistant.service.state.off').some((t) => wrapper.text().includes(t))
		).toBe(true);

		await toggle.trigger('click');
		await flushPromises();

		const call = backend.calls.find((c) => c.command === 'set_assistant_service_enabled');
		expect(call?.args).toEqual({ enabled: true });
		expect(wrapper.findAll('[role="switch"]')[0].attributes('aria-checked')).toBe('true');
	});

	test('enmascarada pero activa y con un modelo remoto: el aviso de remoto se muestra', async () => {
		const wrapper = await mountView({
			unit: { installed: true, enabled: false, active: true, masked: true },
			status: status(false, 'api.ejemplo.com'),
		});
		expect(noticeShown(wrapper, 'api.ejemplo.com')).toBe(true);
		// Y el estado dice «Listo», no «Apagado».
		const shown = (key: string) => textsOf(key).some((t) => wrapper.text().includes(t));
		expect(shown('views.assistant.service.state.ready')).toBe(true);
		expect(shown('views.assistant.service.state.off')).toBe(false);
	});

	test('el aviso de proveedor remoto sale del estado del demonio y no del borrador', async () => {
		// Lo guardado es remoto, pero el demonio corre con un modelo local: sin aviso.
		const local = await mountView({
			config: {
				assistant: { backend: 'openai', url: 'https://api.ejemplo.com/v1', allow_remote: true },
			},
			status: status(true, '127.0.0.1'),
		});
		expect(noticeShown(local, '127.0.0.1')).toBe(false);
		expect(noticeShown(local, 'api.ejemplo.com')).toBe(false);
		view?.unmount();
		backend.restore();
		storeSpy.mockRestore();

		// Al revés: el borrador es local y el demonio habla con un host remoto: aviso, con el host.
		const remote = await mountView({
			config: {},
			status: status(false, 'api.ejemplo.com'),
		});
		expect(noticeShown(remote, 'api.ejemplo.com')).toBe(true);
	});

	test('el campo de la clave aparece sólo con el proveedor openai', async () => {
		const ollama = await mountView({ config: { assistant: { backend: 'ollama' } } });
		expect(ollama.find('input[type="password"]').exists()).toBe(false);
		view?.unmount();
		backend.restore();
		storeSpy.mockRestore();

		const openai = await mountView({ config: { assistant: { backend: 'openai' } } });
		expect(openai.find('input[type="password"]').exists()).toBe(true);
	});

	test('el campo de la clave se deshabilita con el servicio apagado', async () => {
		const wrapper = await mountView({
			config: { assistant: { backend: 'openai' } },
			unit: { ...ACTIVE, active: false },
		});
		expect(wrapper.get('input[type="password"]').attributes('disabled')).toBeDefined();
	});

	test('con el servicio encendido y la URL guardada el campo de la clave se puede usar', async () => {
		const wrapper = await mountView({ config: { assistant: { backend: 'openai' } } });
		expect(wrapper.get('input[type="password"]').attributes('disabled')).toBeUndefined();
	});

	test('si la dirección del borrador se aparta de la guardada, la clave se bloquea', async () => {
		const wrapper = await mountView({ config: { assistant: { backend: 'openai' } } });
		const url = wrapper.get('input[type="url"]');
		await url.setValue('https://otra.com/v1');
		await flushPromises();
		expect(wrapper.get('input[type="password"]').attributes('disabled')).toBeDefined();
	});

	test('elegir OpenAI en el borrador muestra el campo de la clave aunque lo guardado sea ollama', async () => {
		const wrapper = await mountView({ config: { assistant: { backend: 'ollama' } } });
		expect(wrapper.find('input[type="password"]').exists()).toBe(false);
		const openai = wrapper.findAll('[role="radio"]').find((r) => r.text().trim() === 'OpenAI');
		if (!openai) throw new Error('no está la opción OpenAI');
		await openai.trigger('click');
		await flushPromises();
		expect(wrapper.find('input[type="password"]').exists()).toBe(true);
		// Y la dirección de fábrica acompañó el cambio, así que difiere de la guardada.
		expect(wrapper.get('input[type="password"]').attributes('disabled')).toBeDefined();
	});

	test('con la dirección sin guardar el botón «Guardar clave» está deshabilitado y la ayuda lo explica', async () => {
		const wrapper = await mountView({ config: { assistant: { backend: 'openai' } } });
		const save = () =>
			wrapper
				.findAll('button')
				.find((b) => textsOf('views.assistant.key.save').includes(b.text().trim()));
		expect(save()?.attributes('disabled')).toBeUndefined();
		expect(
			textsOf('views.assistant.key.needsSaveModel').some((t) => wrapper.text().includes(t))
		).toBe(false);
		await wrapper.get('input[type="url"]').setValue('https://otra.com/v1');
		await flushPromises();
		expect(save()?.attributes('disabled')).toBeDefined();
		expect(
			textsOf('views.assistant.key.needsSaveModel').some((t) => wrapper.text().includes(t))
		).toBe(true);
	});

	test('con el servicio apagado el botón de la clave está deshabilitado y la ayuda pide encenderlo', async () => {
		const wrapper = await mountView({
			config: { assistant: { backend: 'openai' } },
			unit: { ...ACTIVE, active: false },
		});
		const save = wrapper
			.findAll('button')
			.find((b) => textsOf('views.assistant.key.save').includes(b.text().trim()));
		expect(save?.attributes('disabled')).toBeDefined();
		expect(
			textsOf('views.assistant.key.needsService').some((t) => wrapper.text().includes(t))
		).toBe(true);
	});

	test('un host con «$&» se muestra tal cual en el aviso de remoto y en «se guarda para»', async () => {
		withCatalog();
		const host = 'a$&b$`c.ejemplo.com';
		const wrapper = await mountView({
			config: { assistant: { backend: 'openai', url: `https://${host}/v1` } },
			status: status(false, host),
		});
		expect(noticeShown(wrapper, host)).toBe(true);
		expect(
			textsOf('views.assistant.key.boundTo').some((t) =>
				wrapper.text().includes(t.replace('{0}', () => `https://${host}/v1`))
			)
		).toBe(true);
	});

	test('un motivo de error con «$&» se muestra tal cual', async () => {
		withCatalog();
		backend = fakeBackend({});
		backend.handlers.assistant_unit_state = () => {
			throw new Error('falló $& y $1');
		};
		storeSpy = spyOn(plugin, 'useConfigStore').mockImplementation(
			() => ({ loadConfig: async () => {} }) as unknown as ReturnType<typeof plugin.useConfigStore>
		);
		view = mount(AssistantView, { global: { stubs: { ThemeIcon: true, AppIcon: true } } });
		await flushPromises();
		expect(view.text()).toContain('falló $& y $1');
	});

	test('con el servicio apagado no se le habla al demonio', async () => {
		await mountView({ unit: { ...ACTIVE, active: false, enabled: false } });
		const dbus = backend
			.commands()
			.filter((c) =>
				[
					'assistant_status',
					'assistant_capabilities',
					'assistant_models',
					'assistant_has_provider_key',
				].includes(c)
			);
		expect(dbus).toEqual([]);
	});
});

describe('los sitios web que puede leer Lince en la pantalla', () => {
	const webHosts = () => scopeState?.webAllowedHosts;
	const addButton = (wrapper: VueWrapper) =>
		wrapper
			.findAll('button')
			.find((b) => textsOf('views.assistant.web.add').includes(b.text().trim()));
	const removeButtons = (wrapper: VueWrapper) =>
		wrapper
			.findAll('button')
			.filter((b) => textsOf('views.assistant.web.remove').includes(b.text().trim()));

	test('lista los hosts guardados, cada uno con su botón de quitar', async () => {
		const wrapper = await mountView({
			config: { assistant: { web_allowed_hosts: ['a.com', 'b.org'] } },
		});
		expect(wrapper.text()).toContain('a.com');
		expect(wrapper.text()).toContain('b.org');
		expect(removeButtons(wrapper)).toHaveLength(2);
	});

	test('«Agregar» está deshabilitado con el campo vacío', async () => {
		const wrapper = await mountView({});
		expect(addButton(wrapper)?.attributes('disabled')).toBeDefined();
		await wrapper.find('input[placeholder]').setValue('x.com');
		expect(addButton(wrapper)?.attributes('disabled')).toBeUndefined();
	});

	test('escribir un host y pulsar «Agregar» guarda el host normalizado', async () => {
		const wrapper = await mountView({});
		const input = wrapper
			.findAll('input')
			.find((i) =>
				textsOf('views.assistant.web.placeholder').includes(i.attributes('placeholder') ?? '')
			);
		await input?.setValue('https://Es.Wikipedia.org/wiki/X');
		await addButton(wrapper)?.trigger('click');
		await flushPromises();
		expect(webHosts()).toEqual(['es.wikipedia.org']);
		expect(wrapper.text()).toContain('es.wikipedia.org');
	});

	test('«Quitar» saca el host de la lista y de la configuración', async () => {
		const wrapper = await mountView({
			config: { assistant: { web_allowed_hosts: ['a.com', 'b.org'] } },
		});
		await removeButtons(wrapper)[0].trigger('click');
		await flushPromises();
		expect(webHosts()).toEqual(['b.org']);
		expect(wrapper.text()).not.toContain('a.com');
	});
});

describe('«Compartir con el proveedor remoto» en la pantalla', () => {
	// Servicio (0) + cinco dominios (1-5) + ocho datos compartidos (6-13) + logs del
	// sistema (14) + memoria (15).
	const sharingSwitches = (wrapper: VueWrapper) => wrapper.findAll('[role="switch"]').slice(6, 14);
	const SCOPE: AssistantScope = {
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
		filesRoots: ['/a'],
		webAllowedHosts: ['a.com'],
	};
	const unsupportedShown = (wrapper: VueWrapper) =>
		textsOf('views.assistant.sharing.unsupported').some((text) => wrapper.text().includes(text));

	test('muestra los ocho interruptores con lo que guarda el demonio', async () => {
		const wrapper = await mountView({ scope: SCOPE });
		const switches = sharingSwitches(wrapper);
		expect(switches).toHaveLength(8);
		expect(switches.map((sw) => sw.attributes('aria-checked'))).toEqual([
			'false',
			'true',
			'false',
			'false',
			'false',
			'false',
			'false',
			'false',
		]);
		expect(switches.every((sw) => sw.attributes('disabled') === undefined)).toBe(true);
		expect(unsupportedShown(wrapper)).toBe(false);
	});

	test('encender uno guarda el alcance por D-Bus con ese campo y no escribe vasak.conf', async () => {
		const wrapper = await mountView({ scope: SCOPE });
		await sharingSwitches(wrapper)[4].trigger('click');
		await flushPromises();
		expect(scopeState).toEqual({ ...SCOPE, shareFiles: true });
		expect(backend.commands()).toContain('set_assistant_scope');
		expect(backend.writes()).toEqual([]);
	});

	test('el interruptor de logs figura en «Compartir» y se enciende con lo guardado', async () => {
		const wrapper = await mountView({ scope: { ...SCOPE, shareLogs: true } });
		const switches = sharingSwitches(wrapper);
		expect(switches[5].attributes('aria-checked')).toBe('true');
		await switches[5].trigger('click');
		await flushPromises();
		expect(scopeState).toEqual({ ...SCOPE, shareLogs: false });
		expect(backend.writes()).toEqual([]);
	});

	test('el interruptor «Estado del sistema» figura en «Compartir» y guarda shareStatus', async () => {
		withCatalog();
		const wrapper = await mountView({ scope: SCOPE });
		const key = 'views.assistant.sharing.items.shareStatus.label';
		// `textsOf` devuelve primero la propia clave: se descarta para comparar con el valor del catálogo.
		const label = textsOf(key).slice(1);
		expect(label.length).toBeGreaterThan(0);
		expect(label.some((text) => wrapper.text().includes(text))).toBe(true);
		expect(wrapper.text()).not.toContain(key);
		const switches = sharingSwitches(wrapper);
		expect(switches[6].attributes('aria-checked')).toBe('false');
		await switches[6].trigger('click');
		await flushPromises();
		expect(scopeState).toEqual({ ...SCOPE, shareStatus: true });
		expect(backend.writes()).toEqual([]);
	});

	test('el interruptor «Diagnóstico del sistema» figura en «Compartir» y guarda shareDiagnostics', async () => {
		withCatalog();
		const wrapper = await mountView({ scope: SCOPE });
		const key = 'views.assistant.sharing.items.shareDiagnostics.label';
		// `textsOf` devuelve primero la propia clave: se descarta para comparar con el valor del catálogo.
		const label = textsOf(key).slice(1);
		expect(label.length).toBeGreaterThan(0);
		expect(label.some((text) => wrapper.text().includes(text))).toBe(true);
		expect(wrapper.text()).not.toContain(key);
		const switches = sharingSwitches(wrapper);
		expect(switches[7].attributes('aria-checked')).toBe('false');
		await switches[7].trigger('click');
		await flushPromises();
		expect(scopeState).toEqual({ ...SCOPE, shareDiagnostics: true });
		expect(backend.writes()).toEqual([]);
	});

	test('con un demonio viejo avisa «no disponible» y deshabilita los interruptores', async () => {
		const wrapper = await mountView({ scope: null });
		expect(unsupportedShown(wrapper)).toBe(true);
		expect(sharingSwitches(wrapper).every((sw) => sw.attributes('disabled') !== undefined)).toBe(
			true
		);
	});

	test('con un demonio viejo las carpetas y los sitios siguen yendo a vasak.conf', async () => {
		const wrapper = await mountView({
			scope: null,
			config: { assistant: { web_allowed_hosts: ['a.com', 'b.org'] } },
		});
		const quitar = wrapper
			.findAll('button')
			.filter((b) => textsOf('views.assistant.web.remove').includes(b.text().trim()));
		await quitar[0].trigger('click');
		await flushPromises();
		const section = backend.config().assistant as Record<string, unknown>;
		expect(section.web_allowed_hosts).toEqual(['b.org']);
	});
});

describe('la memoria del asistente en la pantalla', () => {
	const memorySwitch = (wrapper: VueWrapper) => wrapper.findAll('[role="switch"]')[15];
	const shown = (wrapper: VueWrapper, key: string) =>
		textsOf(key).some((text) => wrapper.text().includes(text));
	const clearCalls = () => backend.commands().filter((c) => c === 'clear_assistant_memory');
	const buttonByLabel = (key: string) =>
		Array.from(document.body.querySelectorAll('button')).filter((b) =>
			textsOf(key).includes(b.textContent?.trim() ?? '')
		);
	const dialog = () => document.body.querySelector('[role="dialog"]');

	test('apagada y disponible: el interruptor está habilitado y al encender lo pide', async () => {
		const wrapper = await mountView({});
		const toggle = memorySwitch(wrapper);
		expect(toggle.attributes('aria-checked')).toBe('false');
		expect(toggle.attributes('disabled')).toBeUndefined();
		backend.handlers.set_assistant_memory_enabled = () => {
			backend.handlers.assistant_memory_status = () => ({ ...MEMORY, enabled: true });
		};
		await toggle.trigger('click');
		await flushPromises();
		const call = backend.calls.find((c) => c.command === 'set_assistant_memory_enabled');
		expect(call?.args).toEqual({ enabled: true });
		expect(memorySwitch(wrapper).attributes('aria-checked')).toBe('true');
	});

	test('encendida: el interruptor sale encendido y apagarla no borra', async () => {
		const wrapper = await mountView({ memory: { ...MEMORY, enabled: true, bytes: 100 } });
		expect(memorySwitch(wrapper).attributes('aria-checked')).toBe('true');
		await memorySwitch(wrapper).trigger('click');
		await flushPromises();
		const call = backend.calls.find((c) => c.command === 'set_assistant_memory_enabled');
		expect(call?.args).toEqual({ enabled: false });
		expect(clearCalls()).toHaveLength(0);
	});

	test('encendida pero no disponible: se puede apagar y se muestra el motivo', async () => {
		const wrapper = await mountView({
			memory: { enabled: true, available: false, reason: 'llavero bloqueado', bytes: 0 },
		});
		expect(memorySwitch(wrapper).attributes('disabled')).toBeUndefined();
		expect(wrapper.text()).toContain('llavero bloqueado');
	});

	test('apagada y no disponible: el interruptor queda deshabilitado con el motivo remoto', async () => {
		const wrapper = await mountView({
			memory: { enabled: false, available: false, reason: 'sin llave', bytes: 0 },
		});
		expect(memorySwitch(wrapper).attributes('disabled')).toBeDefined();
		expect(wrapper.text()).toContain('sin llave');
	});

	test('muestra cuánto ocupa', async () => {
		const wrapper = await mountView({ memory: { ...MEMORY, bytes: 1536 } });
		expect(
			textsOf('views.assistant.memory.size').some((t) =>
				wrapper.text().includes(t.replace('{0}', () => '1.5 KB'))
			)
		).toBe(true);
	});

	test('con un demonio viejo, la fila dice que hay que actualizar y no se puede tocar', async () => {
		const wrapper = await mountView({ memory: null });
		expect(shown(wrapper, 'views.assistant.memory.unsupported')).toBe(true);
		expect(memorySwitch(wrapper).attributes('disabled')).toBeDefined();
		expect(wrapper.text()).not.toContain('1.5 KB');
	});

	test('si la lectura de la memoria se rechaza, muestra el motivo y bloquea interruptor y borrado', async () => {
		withCatalog();
		const wrapper = await mountView({ memoryError: 'llavero bloqueado' });
		const readError = textsOf('views.assistant.memory.readError')[1] ?? '';
		expect(wrapper.text()).toContain(readError.replace('{0}', () => 'Error: llavero bloqueado'));
		expect(wrapper.text()).not.toContain(textsOf('views.assistant.memory.unsupported')[1]);
		expect(memorySwitch(wrapper).attributes('disabled')).toBeDefined();
		expect(buttonByLabel('views.assistant.memory.clear')[0].disabled).toBe(true);
	});

	test('con el servicio apagado el interruptor se puede tocar, avisa que encenderá el servicio y no consulta la memoria', async () => {
		const wrapper = await mountView({ unit: { ...ACTIVE, active: false, enabled: false } });
		expect(shown(wrapper, 'views.assistant.memory.turnsOnService')).toBe(true);
		expect(memorySwitch(wrapper).attributes('disabled')).toBeUndefined();
		expect(backend.commands()).not.toContain('assistant_memory_status');
	});

	test('encender la memoria con el servicio apagado enciende el servicio y recién después la habilita', async () => {
		let unit = { ...ACTIVE, active: false, enabled: false };
		const wrapper = await mountView({ unit });
		backend.handlers.assistant_unit_state = () => unit;
		backend.handlers.set_assistant_service_enabled = () => {
			unit = { ...ACTIVE, active: true, enabled: true };
			return unit;
		};
		backend.handlers.set_assistant_memory_enabled = () => {
			backend.handlers.assistant_memory_status = () => ({ ...MEMORY, enabled: true });
		};
		await memorySwitch(wrapper).trigger('click');
		await flushPromises();
		const order = backend.commands();
		expect(order).toContain('set_assistant_service_enabled');
		expect(order.indexOf('set_assistant_memory_enabled')).toBeGreaterThan(
			order.indexOf('set_assistant_service_enabled')
		);
	});

	test('«Borrar memoria» está deshabilitado si no hay nada para borrar', async () => {
		await mountView({});
		const [clear] = buttonByLabel('views.assistant.memory.clear');
		expect(clear.disabled).toBe(true);
	});

	test('el botón sólo abre el diálogo: no borra', async () => {
		await mountView({ memory: { ...MEMORY, bytes: 4096 } });
		expect(dialog()).toBeNull();
		buttonByLabel('views.assistant.memory.clear')[0].click();
		await flushPromises();
		expect(dialog()).not.toBeNull();
		expect(clearCalls()).toHaveLength(0);
	});

	test('cancelar cierra el diálogo y no borra', async () => {
		await mountView({ memory: { ...MEMORY, bytes: 4096 } });
		buttonByLabel('views.assistant.memory.clear')[0].click();
		await flushPromises();
		const cancel = Array.from(document.body.querySelectorAll('[role="dialog"] button')).find((b) =>
			textsOf('common.cancel').includes(b.textContent?.trim() ?? '')
		) as HTMLButtonElement | undefined;
		if (!cancel) throw new Error('no está «Cancelar»');
		cancel.click();
		await flushPromises();
		expect(dialog()).toBeNull();
		expect(clearCalls()).toHaveLength(0);
	});

	test('confirmar borra una vez y cierra el diálogo', async () => {
		await mountView({ memory: { ...MEMORY, bytes: 4096 } });
		buttonByLabel('views.assistant.memory.clear')[0].click();
		await flushPromises();
		const confirm = Array.from(document.body.querySelectorAll('[role="dialog"] button')).find((b) =>
			textsOf('views.assistant.memory.clear').includes(b.textContent?.trim() ?? '')
		) as HTMLButtonElement | undefined;
		if (!confirm) throw new Error('no está el botón de confirmar');
		confirm.click();
		await flushPromises();
		expect(clearCalls()).toHaveLength(1);
		expect(dialog()).toBeNull();
	});
});

describe('la pantalla del asistente: selector de proveedor', () => {
	const GROQ = {
		backend: 'openai',
		url: 'https://api.groq.com/openai/v1',
		model: 'llama-3.3-70b-versatile',
		allowRemote: true,
	};
	/** El desplegable de proveedores: el que ofrece a Groq entre sus opciones. */
	const providerSelect = (wrapper: VueWrapper) => {
		const found = wrapper.findAllComponents(SearchSelect).find((candidate) => {
			const options = candidate.props('options') as Array<Record<string, unknown>>;
			return Array.isArray(options) && options.some((option) => option.valor === 'groq');
		});
		if (!found) throw new Error('no está el selector de proveedor');
		return found;
	};
	const optionIds = (wrapper: VueWrapper) =>
		(providerSelect(wrapper).props('options') as Array<{ valor: string }>).map((o) => o.valor);
	const pick = async (wrapper: VueWrapper, id: string) => {
		providerSelect(wrapper).vm.$emit('update:modelValue', id);
		await flushPromises();
	};
	const says = (wrapper: { text: () => string }, key: string) =>
		textsOf(key).some((text) => wrapper.text().includes(text));

	test('con un demonio viejo (sin GetProvider) el selector queda deshabilitado', async () => {
		const wrapper = await mountView({ provider: null });
		expect(providerSelect(wrapper).props('disabled')).toBe(true);
	});

	test('con el demonio al día el selector se puede tocar y ofrece FreeAI, OpenRouter y Anthropic', async () => {
		const wrapper = await mountView({ provider: GROQ });
		expect(providerSelect(wrapper).props('disabled')).toBe(false);
		expect(optionIds(wrapper)).toEqual(
			expect.arrayContaining(['freeai', 'openrouter', 'anthropic'])
		);
	});

	test('el selector es una lista desplegable y no una grilla de botones por proveedor', async () => {
		const wrapper = await mountView({ provider: GROQ });
		expect(providerSelect(wrapper).props('searchable')).toBe(false);
		const buttonTexts = wrapper.findAll('button').map((b) => b.text());
		expect(buttonTexts.filter((text) => text.includes('FreeAI'))).toHaveLength(0);
	});

	test('el proveedor guardado figura «En uso» mientras no haya un cambio pendiente', async () => {
		const wrapper = await mountView({ provider: GROQ });
		expect(providerSelect(wrapper).props('modelValue')).toBe('groq');
		expect(says(wrapper, 'views.assistant.provider.current')).toBe(true);
		expect(says(wrapper, 'views.assistant.provider.savedPending')).toBe(false);
	});

	test('elegir un proveedor de clave abre el panel para aplicarlo, con su dirección', async () => {
		const wrapper = await mountView({ provider: GROQ });
		const applyShown = () =>
			wrapper
				.findAll('button')
				.some((b) => textsOf('views.assistant.provider.apply').includes(b.text().trim()));
		expect(applyShown()).toBe(false);
		await pick(wrapper, 'freeai');
		expect(providerSelect(wrapper).props('modelValue')).toBe('freeai');
		expect(applyShown()).toBe(true);
		expect(wrapper.text()).toContain('www.freeai.com');
	});

	test('tras guardar otro proveedor dice «pendiente de reinicio» y deja de decir «En uso»', async () => {
		const wrapper = await mountView({ provider: GROQ });
		let saved = GROQ;
		backend.handlers.set_assistant_provider = (args) => {
			saved = {
				backend: String(args?.backend),
				url: String(args?.url),
				model: String(args?.model),
				allowRemote: args?.allowRemote === true,
			};
		};
		backend.handlers.get_assistant_provider = () => saved;
		await pick(wrapper, 'ollama');
		const apply = wrapper
			.findAll('button')
			.find((b) => textsOf('views.assistant.provider.apply').includes(b.text().trim()));
		if (!apply) throw new Error('no está «Usar este proveedor»');
		await apply.trigger('click');
		await flushPromises();
		expect(says(wrapper, 'views.assistant.provider.savedPending')).toBe(true);
		expect(says(wrapper, 'views.assistant.provider.current')).toBe(false);
	});

	test('Anthropic no aparece entre los proveedores de «Avanzado»', async () => {
		const wrapper = await mountView({ provider: GROQ });
		const control = wrapper
			.findAllComponents({ name: 'SegmentedControl' })
			.find((candidate) => JSON.stringify(candidate.props('options')).includes('Ollama'));
		const options = JSON.stringify(control?.props('options') ?? null);
		expect(options).toContain('OpenAI');
		expect(options).not.toContain('Anthropic');
	});
});

describe('los logs que puede leer Lince en la pantalla', () => {
	const SCOPE: AssistantScope = {
		shareMemory: false,
		shareMail: false,
		shareCalendar: false,
		shareContacts: false,
		shareFiles: false,
		shareLogs: false,
		logsAllowSystem: false,
		shareStatus: false,
		shareDiagnostics: false,
		logsAllowedUnits: ['a.service'],
		filesRoots: [],
		webAllowedHosts: [],
	};
	const systemSwitch = (wrapper: VueWrapper) => wrapper.findAll('[role="switch"]')[14];
	const buttonNamed = (wrapper: VueWrapper, key: string) =>
		wrapper.findAll('button').filter((b) => textsOf(key).includes(b.text().trim()));

	test('muestra el interruptor del journal del sistema apagado y la unidad guardada', async () => {
		const wrapper = await mountView({ scope: SCOPE });
		expect(systemSwitch(wrapper).attributes('aria-checked')).toBe('false');
		expect(systemSwitch(wrapper).attributes('disabled')).toBeUndefined();
		expect(wrapper.text()).toContain('a.service');
	});

	test('encender el journal del sistema guarda el alcance por D-Bus sin tocar vasak.conf', async () => {
		const wrapper = await mountView({ scope: SCOPE });
		await systemSwitch(wrapper).trigger('click');
		await flushPromises();
		expect(scopeState).toEqual({ ...SCOPE, logsAllowSystem: true });
		expect(backend.writes()).toEqual([]);
	});

	test('escribir una unidad y pulsar «Agregar» la suma a la lista del alcance', async () => {
		const wrapper = await mountView({ scope: SCOPE });
		const input = wrapper.findAll('input').find((i) => {
			const ph = i.attributes('placeholder') ?? '';
			return textsOf('views.assistant.logs.units.placeholder').includes(ph);
		});
		expect(input).toBeDefined();
		await input?.setValue('user@1000.service');
		await buttonNamed(wrapper, 'views.assistant.logs.units.add')[0].trigger('click');
		await flushPromises();
		expect(scopeState?.logsAllowedUnits).toEqual(['a.service', 'user@1000.service']);
	});

	test('«Quitar» saca la unidad del alcance', async () => {
		const wrapper = await mountView({ scope: SCOPE });
		await buttonNamed(wrapper, 'views.assistant.logs.units.remove')[0].trigger('click');
		await flushPromises();
		expect(scopeState?.logsAllowedUnits).toEqual([]);
	});

	test('con un demonio viejo el interruptor y el editor quedan deshabilitados', async () => {
		const wrapper = await mountView({ scope: null });
		expect(systemSwitch(wrapper).attributes('disabled')).toBeDefined();
		const quitar = buttonNamed(wrapper, 'views.assistant.logs.units.add');
		expect(quitar.every((b) => b.attributes('disabled') !== undefined)).toBe(true);
	});
});
