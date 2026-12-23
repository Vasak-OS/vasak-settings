/** La sección `assistant` de `vasak.conf` y la validación del borrador del modelo. */

import { describe, expect, test } from 'bun:test';
import {
	ASSISTANT_NAME_MAX,
	canSaveKey,
	DEFAULT_ASSISTANT_NAME,
	DEFAULT_URLS,
	isLoopbackHost,
	type ModelDraft,
	normalizeAssistantName,
	normalizedDraftUrl,
	normalizeLogUnit,
	normalizeWebHost,
	readAssistantConfig,
	validateModelDraft,
	writeAssistantConfig,
} from '../src/utils/assistant-config';

describe('normalizeAssistantName', () => {
	test('recorta los espacios', () => {
		expect(normalizeAssistantName('  Ada  ')).toBe('Ada');
	});

	test('un nombre vacío vuelve vacío: vale el de fábrica', () => {
		expect(normalizeAssistantName('')).toBe('');
		expect(normalizeAssistantName('   ')).toBe('');
	});

	test('32 caracteres entran y 33 no', () => {
		expect(normalizeAssistantName('a'.repeat(ASSISTANT_NAME_MAX))).toBe('a'.repeat(32));
		expect(normalizeAssistantName('a'.repeat(ASSISTANT_NAME_MAX + 1))).toBeNull();
	});

	test('el largo se cuenta en caracteres, no en unidades UTF-16', () => {
		expect(normalizeAssistantName('😀'.repeat(32))).toBe('😀'.repeat(32));
		expect(normalizeAssistantName('😀'.repeat(33))).toBeNull();
	});

	test('los caracteres de control se rechazan', () => {
		for (const raw of ['Li\nnce', 'Li\u0000nce', 'Li\tnce', 'Li\u007fnce', 'Li\u0085nce']) {
			expect(normalizeAssistantName(raw)).toBeNull();
		}
	});
});

describe('readAssistantConfig', () => {
	test('sin archivo o sin sección quedan los valores de fábrica', () => {
		for (const config of [null, undefined, {}, { assistant: null }, { assistant: 'x' }, 3]) {
			expect(readAssistantConfig(config)).toEqual({
				name: DEFAULT_ASSISTANT_NAME,
				backend: 'ollama',
				url: DEFAULT_URLS.ollama,
				model: '',
				allowRemote: false,
				filesRoots: [],
				webAllowedHosts: [],
			});
		}
	});

	test('lee todas las claves de la sección', () => {
		const config = {
			assistant: {
				name: 'Ada',
				backend: 'openai',
				url: ' https://api.ejemplo.com/v1 ',
				model: ' gpt-x ',
				allow_remote: true,
			},
		};
		expect(readAssistantConfig(config)).toEqual({
			name: 'Ada',
			backend: 'openai',
			url: 'https://api.ejemplo.com/v1',
			model: 'gpt-x',
			allowRemote: true,
			filesRoots: [],
			webAllowedHosts: [],
		});
	});

	test('lee las carpetas de Lince y descarta lo que no es texto, lo vacío y lo repetido', () => {
		const config = {
			assistant: {
				lince_files_roots: [' /home/a ', 3, null, '', '   ', '/home/b', '/home/a', {}],
			},
		};
		expect(readAssistantConfig(config).filesRoots).toEqual(['/home/a', '/home/b']);
	});

	test('si las carpetas no son una lista, quedan vacías', () => {
		expect(readAssistantConfig({ assistant: { lince_files_roots: '/home/a' } }).filesRoots).toEqual(
			[]
		);
	});

	test('la URL por omisión sigue al proveedor', () => {
		expect(readAssistantConfig({ assistant: { backend: 'openai' } }).url).toBe(DEFAULT_URLS.openai);
	});

	test('un archivo escrito a mano con tipos equivocados no rompe nada', () => {
		const config = readAssistantConfig({
			assistant: { name: 5, backend: 'otro', url: 7, model: {}, allow_remote: 'yes' },
		});
		expect(config.name).toBe(DEFAULT_ASSISTANT_NAME);
		expect(config.backend).toBe('ollama');
		expect(config.url).toBe(DEFAULT_URLS.ollama);
		expect(config.model).toBe('');
		expect(typeof config.allowRemote).toBe('boolean');
	});

	test('un nombre inválido en el archivo cae al de fábrica', () => {
		expect(readAssistantConfig({ assistant: { name: 'x'.repeat(40) } }).name).toBe('Lince');
		expect(readAssistantConfig({ assistant: { name: '   ' } }).name).toBe('Lince');
	});
});

describe('writeAssistantConfig', () => {
	test('conserva las claves ajenas, de la raíz y de la sección', () => {
		const config = {
			style: { radius: 8 },
			assistant: { name: 'Ada', futura: 'clave del demonio' },
		};
		writeAssistantConfig(config, { model: 'llama3' });
		expect(config).toEqual({
			style: { radius: 8 },
			assistant: { name: 'Ada', futura: 'clave del demonio', model: 'llama3' },
		});
	});

	test('lo que no viene en el parche no se toca', () => {
		const config = { assistant: { name: 'Ada', backend: 'openai', allow_remote: true } };
		writeAssistantConfig(config, { url: 'https://x.com' });
		expect(config.assistant).toEqual({
			name: 'Ada',
			backend: 'openai',
			allow_remote: true,
			url: 'https://x.com',
		});
	});

	test('una cadena vacía borra la clave', () => {
		const config = { assistant: { name: 'Ada', model: 'llama3' } };
		writeAssistantConfig(config, { name: '', model: '   ' });
		expect(config.assistant).toEqual({});
	});

	test('allowRemote falso se escribe: no cuenta como «sin valor»', () => {
		const config = { assistant: { allow_remote: true } };
		writeAssistantConfig(config, { allowRemote: false });
		expect(config.assistant).toEqual({ allow_remote: false });
	});

	test('crea la sección si no estaba y recorta los valores', () => {
		const config: Record<string, unknown> = {};
		writeAssistantConfig(config, { name: ' Ada ', backend: 'ollama', allowRemote: true });
		expect(config).toEqual({
			assistant: { name: 'Ada', backend: 'ollama', allow_remote: true },
		});
	});
});

describe('writeAssistantConfig: carpetas de Lince', () => {
	test('escribe la lista y conserva el resto de la sección y de la raíz', () => {
		const config = { style: { radius: 8 }, assistant: { name: 'Ada', model: 'm' } };
		writeAssistantConfig(config, { filesRoots: ['/home/a', '/home/b'] });
		expect(config).toEqual({
			style: { radius: 8 },
			assistant: { name: 'Ada', model: 'm', lince_files_roots: ['/home/a', '/home/b'] },
		});
	});

	test('una lista vacía borra la clave y conserva el resto', () => {
		const config = { assistant: { name: 'Ada', lince_files_roots: ['/home/a'] } };
		writeAssistantConfig(config, { filesRoots: [] });
		expect(config.assistant).toEqual({ name: 'Ada' });
	});

	test('limpia la lista al escribirla: recorta, quita vacíos y repetidos', () => {
		const config: Record<string, unknown> = {};
		writeAssistantConfig(config, { filesRoots: [' /home/a ', '', '/home/a'] });
		expect(config).toEqual({ assistant: { lince_files_roots: ['/home/a'] } });
	});

	test('sin filesRoots en el parche no se tocan las carpetas', () => {
		const config = { assistant: { lince_files_roots: ['/home/a'] } };
		writeAssistantConfig(config, { name: 'Ada' });
		expect(config.assistant).toEqual({ name: 'Ada', lince_files_roots: ['/home/a'] });
	});
});

describe('isLoopbackHost', () => {
	test('localhost, 127/8 y ::1 son locales', () => {
		for (const url of [
			'http://localhost:11434',
			'http://LOCALHOST',
			'http://127.0.0.1:8080/v1',
			'http://127.9.8.7',
			'http://[::1]:11434',
		]) {
			expect(isLoopbackHost(url)).toBe(true);
		}
	});

	test('lo demás no lo es, aunque lo parezca', () => {
		for (const url of [
			'https://api.openai.com',
			'http://10.0.0.5',
			'http://192.168.1.2',
			'http://128.0.0.1',
			'http://ia.localhost/v1',
			'http://localhost.evil.com',
			'http://127.0.0.1.evil.com',
			'http://notlocalhost',
			'http://[::2]',
		]) {
			expect(isLoopbackHost(url)).toBe(false);
		}
	});

	test('una URL ilegible no es local', () => {
		expect(isLoopbackHost('')).toBe(false);
		expect(isLoopbackHost('no es url')).toBe(false);
		expect(isLoopbackHost('localhost')).toBe(false);
	});
});

describe('validateModelDraft', () => {
	const ok: ModelDraft = {
		backend: 'ollama',
		url: 'http://127.0.0.1:11434',
		model: '',
		remote: false,
	};
	const key = (name: string) => `views.assistant.errors.${name}`;

	test('un borrador local sobre loopback es válido', () => {
		expect(validateModelDraft(ok)).toEqual([]);
	});

	test('un proveedor desconocido se señala', () => {
		expect(validateModelDraft({ ...ok, backend: 'otro' })).toEqual([key('backend')]);
	});

	test('una URL ilegible o de otro esquema es un solo error de url', () => {
		for (const url of ['', 'no es url', 'ftp://x.com', 'file:///etc/passwd']) {
			expect(validateModelDraft({ ...ok, url })).toEqual([key('url')]);
		}
	});

	test('la URL no puede llevar usuario ni contraseña', () => {
		expect(validateModelDraft({ ...ok, url: 'http://u:p@127.0.0.1:1' })).toContain(key('urlUser'));
		expect(validateModelDraft({ ...ok, url: 'http://u@127.0.0.1:1' })).toContain(key('urlUser'));
	});

	test('modo local con un host que no es loopback se rechaza', () => {
		expect(validateModelDraft({ ...ok, url: 'https://api.openai.com/v1' })).toEqual([
			key('localHost'),
		]);
	});

	test('modo remoto exige https y modelo', () => {
		const remote = { ...ok, backend: 'openai', remote: true };
		expect(validateModelDraft({ ...remote, url: 'http://api.ejemplo.com', model: 'm' })).toEqual([
			key('remoteHttps'),
		]);
		expect(validateModelDraft({ ...remote, url: 'https://api.ejemplo.com', model: '  ' })).toEqual([
			key('remoteModel'),
		]);
		expect(validateModelDraft({ ...remote, url: 'http://api.ejemplo.com' })).toEqual([
			key('remoteHttps'),
			key('remoteModel'),
		]);
		expect(validateModelDraft({ ...remote, url: 'https://api.ejemplo.com', model: 'm' })).toEqual(
			[]
		);
	});

	test('modo remoto sobre loopback no exige https ni modelo', () => {
		expect(validateModelDraft({ ...ok, remote: true })).toEqual([]);
	});
});

describe('normalizedDraftUrl y canSaveKey', () => {
	const draft: ModelDraft = {
		backend: 'openai',
		url: ' https://api.ejemplo.com/v1 ',
		model: '',
		remote: true,
	};
	const saved = readAssistantConfig({
		assistant: { backend: 'openai', url: 'https://api.ejemplo.com/v1' },
	});

	test('la URL del borrador se recorta y, vacía, vale la de fábrica del proveedor', () => {
		expect(normalizedDraftUrl(draft)).toBe('https://api.ejemplo.com/v1');
		expect(normalizedDraftUrl({ ...draft, url: '  ' })).toBe(DEFAULT_URLS.openai);
		expect(normalizedDraftUrl({ ...draft, backend: 'ollama', url: '' })).toBe(DEFAULT_URLS.ollama);
		expect(normalizedDraftUrl({ ...draft, backend: 'otro', url: '' })).toBe('');
	});

	test('la clave sólo sale con el servicio encendido y la URL del borrador igual a la guardada', () => {
		expect(canSaveKey({ active: true }, saved, draft)).toBe(true);
		expect(canSaveKey({ active: false }, saved, draft)).toBe(false);
		expect(canSaveKey(null, saved, draft)).toBe(false);
		expect(canSaveKey(undefined, saved, draft)).toBe(false);
		expect(canSaveKey({ active: true }, saved, { ...draft, url: 'https://otra.com/v1' })).toBe(
			false
		);
	});
});

describe('normalizeWebHost', () => {
	test('deja sólo el host: sin esquema, puerto, ruta, consulta ni fragmento', () => {
		expect(normalizeWebHost('https://Es.Wikipedia.org:8443/wiki/X?q=1#y')).toBe('es.wikipedia.org');
	});

	test('saca las credenciales', () => {
		expect(normalizeWebHost('https://user:clave@example.com/a')).toBe('example.com');
		expect(normalizeWebHost('user@example.com')).toBe('example.com');
	});

	test('recorta, pasa a minúsculas y saca el punto final', () => {
		expect(normalizeWebHost('  Example.COM.  ')).toBe('example.com');
		expect(normalizeWebHost('example.com:80')).toBe('example.com');
	});

	test('un IPv6 entre corchetes conserva sus dos puntos pero pierde el puerto', () => {
		expect(normalizeWebHost('[::1]')).toBe('[::1]');
		expect(normalizeWebHost('http://[::1]:8080/x')).toBe('[::1]');
		expect(normalizeWebHost('[2606:4700::1]:443')).toBe('[2606:4700::1]');
	});

	test('una cadena vacía o sin host da vacío', () => {
		expect(normalizeWebHost('')).toBe('');
		expect(normalizeWebHost('   ')).toBe('');
		expect(normalizeWebHost('https://')).toBe('');
		expect(normalizeWebHost('/solo/ruta')).toBe('');
	});
});

describe('sitios web permitidos en la configuración', () => {
	test('sin la clave, la lista está vacía', () => {
		expect(readAssistantConfig({ assistant: {} }).webAllowedHosts).toEqual([]);
	});

	test('lee web_allowed_hosts', () => {
		const config = { assistant: { web_allowed_hosts: ['a.com', 'b.org'] } };
		expect(readAssistantConfig(config).webAllowedHosts).toEqual(['a.com', 'b.org']);
	});

	test('escribe la lista y se lee igual (ida y vuelta)', () => {
		const config: Record<string, unknown> = { assistant: { name: 'Ada' } };
		writeAssistantConfig(config, { webAllowedHosts: ['a.com', 'b.org'] });
		expect((config.assistant as Record<string, unknown>).web_allowed_hosts).toEqual([
			'a.com',
			'b.org',
		]);
		expect(readAssistantConfig(config).webAllowedHosts).toEqual(['a.com', 'b.org']);
		expect(readAssistantConfig(config).name).toBe('Ada');
	});

	test('una lista vacía borra la clave', () => {
		const config = { assistant: { web_allowed_hosts: ['a.com'] } };
		writeAssistantConfig(config, { webAllowedHosts: [] });
		expect('web_allowed_hosts' in config.assistant).toBe(false);
	});
});

describe('normalizeLogUnit', () => {
	test('recorta los espacios', () => {
		expect(normalizeLogUnit('  foo.service \n')).toBe('foo.service');
	});

	test('acepta unidades systemd comunes', () => {
		expect(normalizeLogUnit('foo.service')).toBe('foo.service');
		expect(normalizeLogUnit('user@1000.service')).toBe('user@1000.service');
		expect(normalizeLogUnit('dbus-broker.service')).toBe('dbus-broker.service');
	});

	test('un valor vacío o de puros espacios da vacío', () => {
		expect(normalizeLogUnit('')).toBe('');
		expect(normalizeLogUnit('   ')).toBe('');
	});

	test('rechaza nombres con caracteres fuera del patrón', () => {
		expect(normalizeLogUnit('foo bar.service')).toBe('');
		expect(normalizeLogUnit('foo;rm.service')).toBe('');
		expect(normalizeLogUnit('-foo.service')).toBe('');
		expect(normalizeLogUnit('a/b.service')).toBe('');
	});
});
