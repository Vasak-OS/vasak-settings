import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { selectAccessibleName } from '../src/utils/select-a11y';

const options = [
	{ label: 'Español', value: 'es_AR.UTF-8' },
	{ label: 'English', value: 'en_US.UTF-8' },
	{ label: 'Português', value: 'pt_BR.UTF-8' },
];

describe('selectAccessibleName', () => {
	test('anuncia la etiqueta y la opción elegida', () => {
		expect(selectAccessibleName('Idioma del sistema', options, 'es_AR.UTF-8')).toBe(
			'Idioma del sistema: Español'
		);
	});

	test('elige la opción que corresponde al valor entre varias', () => {
		expect(selectAccessibleName('Idioma', options, 'pt_BR.UTF-8')).toBe('Idioma: Português');
		expect(selectAccessibleName('Idioma', options, 'en_US.UTF-8')).toBe('Idioma: English');
	});

	test('con un valor que no está en las opciones devuelve sólo la etiqueta', () => {
		expect(selectAccessibleName('Idioma', options, 'fr_FR.UTF-8')).toBe('Idioma');
	});

	test('con el valor vacío devuelve sólo la etiqueta', () => {
		expect(selectAccessibleName('Idioma', options, '')).toBe('Idioma');
	});

	test('sin opciones devuelve sólo la etiqueta', () => {
		expect(selectAccessibleName('Idioma', [], 'es_AR.UTF-8')).toBe('Idioma');
	});
});

describe('LanguageKeyboardView', () => {
	test('los seis selectores llevan el nombre accesible con el valor elegido', () => {
		const source = readFileSync(
			join(import.meta.dir, '..', 'src/views/LanguageKeyboardView.vue'),
			'utf8'
		);
		const selects = source.match(/<SelectField\b[^>]*>/g) ?? [];
		expect(selects.length).toBe(6);
		for (const tag of selects) {
			expect(tag).toMatch(/v-bind="\{ 'aria-label': selectAccessibleName\(/);
		}
	});
});
