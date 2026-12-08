/** Los `invoke` de agregar idiomas: comando y argumentos exactos. */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { generateLocale, getInstallableLocales } from '../src/services/language.service';
import { type FakeBackend, fakeBackend } from './screen-time-backend';

let backend: FakeBackend;
beforeEach(() => {
	backend = fakeBackend({});
});
afterEach(() => backend.restore());

describe('language.service', () => {
	test('pide los idiomas instalables y devuelve lo que contesta el comando', async () => {
		backend.handlers.get_installable_locales = () => ['de_DE.UTF-8', 'fr_FR.UTF-8'];

		expect(await getInstallableLocales()).toEqual(['de_DE.UTF-8', 'fr_FR.UTF-8']);
		expect(backend.calls).toEqual([{ command: 'get_installable_locales', args: undefined }]);
	});

	test('agregar un idioma manda el locale elegido a generate_locale', async () => {
		await generateLocale('de_DE.UTF-8');

		expect(backend.calls).toEqual([
			{ command: 'generate_locale', args: { locale: 'de_DE.UTF-8' } },
		]);
	});
});
