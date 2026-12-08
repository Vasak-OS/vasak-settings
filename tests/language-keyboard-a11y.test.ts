/**
 * Los selectores de «Idioma y Teclado» se anuncian como «etiqueta: valor».
 *
 * Cada `SelectField` va dentro de un `FormGroup` que dibuja la etiqueta visible
 * (`<label for>`). El botón del selector, en cambio, sólo mostraba el valor
 * elegido, y el lector de pantalla decía «Español» sin decir de qué campo. Eso
 * lo resolvía un ayudante propio; desde vue-libvasak 2.24.0
 * lo hace la propiedad `fieldLabel` del `SelectField`, que compone
 * «etiqueta: valor» en el `aria-label` del botón sin dibujar otra etiqueta.
 * Esta prueba fija que la pantalla se la pase a los seis.
 */

import { afterEach, describe, expect, type Mock, spyOn, test } from 'bun:test';
import * as i18n from '@vasakgroup/tauri-plugin-i18n';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import LanguageKeyboardView from '../src/views/LanguageKeyboardView.vue';
import { type FakeBackend, fakeBackend, textsOf } from './screen-time-backend';

let catalogSpy: Mock<typeof i18n.useI18n> | null = null;
let backend: FakeBackend;
let view: VueWrapper | null = null;

afterEach(() => {
	catalogSpy?.mockRestore();
	view?.unmount();
	view = null;
	backend.restore();
});

// El i18n propio no interpola y, según el orden de los archivos, la clave llega
// cruda o traducida: se resuelve igual que en `cursor-view.test.ts`.
const label = (key: string) => textsOf(`views.languageKeyboard.${key}`).at(-1) as string;

async function mountView() {
	backend = fakeBackend({});
	backend.handlers.get_available_locales = () => ['es_AR.UTF-8', 'en_US.UTF-8'];
	backend.handlers.get_installable_locales = () => ['fr_FR.UTF-8'];
	backend.handlers.get_current_locale = () => ({ LANG: 'es_AR.UTF-8' });
	backend.handlers.get_available_keyboard_layouts = () => [
		{ code: 'us', description: 'English' },
		{ code: 'es', description: 'Spanish' },
	];
	backend.handlers.get_available_keyboard_variants = () => [];
	backend.handlers.get_available_keyboard_switch_options = () => [
		{ code: 'grp:alt_shift_toggle', description: 'Alt+Shift' },
	];
	// Con dos distribuciones aparece también el atajo para alternarlas.
	backend.handlers.get_keyboard_layouts_from_wayfire = () => ({
		layouts: 'us,es',
		variant: '',
		switch_option: 'grp:alt_shift_toggle',
	});
	catalogSpy = spyOn(i18n, 'useI18n').mockImplementation(
		() =>
			({ t: (key: string) => textsOf(key).at(-1) ?? key }) as unknown as ReturnType<
				typeof i18n.useI18n
			>
	);
	view = mount(LanguageKeyboardView, { global: { stubs: { ThemeIcon: true, AppIcon: true } } });
	await flushPromises();
	return view;
}

describe('los selectores de idioma y teclado', () => {
	test('el botón de cada selector se anuncia como «etiqueta: valor»', async () => {
		const wrapper = await mountView();

		const names = wrapper
			.findAll('button[aria-label]')
			.map((button) => button.attributes('aria-label'));

		expect(names).toContain(`${label('language')}: es_AR.UTF-8`);
		expect(names).toContain(`${label('primaryLayout')}: English (us)`);
		expect(names).toContain(`${label('secondaryLayout')}: Spanish (es)`);
		expect(names).toContain(`${label('switchShortcut')}: Alt+Shift`);
	});

	test('los seis selectores llevan nombre y ninguno dibuja una etiqueta de más', async () => {
		const wrapper = await mountView();

		for (const key of [
			'language',
			'addLanguage',
			'primaryLayout',
			'secondaryLayout',
			'variant',
			'switchShortcut',
		]) {
			const named = wrapper
				.findAll('button[aria-label]')
				.filter((b) => b.attributes('aria-label')?.startsWith(`${label(key)}`));
			expect(named.length, key).toBeGreaterThan(0);
		}

		// Sólo las etiquetas visibles de los `FormGroup`: una por selector.
		expect(wrapper.findAll('label')).toHaveLength(6);
	});
});
