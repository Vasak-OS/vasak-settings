/**
 * Los controles de «Portapapeles»: la advertencia de «sin cifrar» a la vista
 * siempre, los límites bloqueados sin persistencia y un evento por control.
 */

import { describe, expect, test } from 'bun:test';
import { AlertMessage, NumberField, SettingRow, SwitchToggle } from '@vasakgroup/vue-libvasak';
import { mount } from '@vue/test-utils';
import ClipboardControls from '../src/components/clipboard/ClipboardControls.vue';
import type { ClipboardSettings } from '../src/utils/clipboard-settings';
import { textsOf } from './screen-time-backend';

const OFF: ClipboardSettings = { persist: false, retentionCount: 25, retentionDays: 30 };
const ON: ClipboardSettings = { persist: true, retentionCount: 25, retentionDays: 30 };

const mountControls = (
	settings: ClipboardSettings,
	extra: { saving?: boolean; loaded?: boolean } = {}
) =>
	mount(ClipboardControls, {
		props: { settings, saving: false, loaded: true, ...extra },
		attachTo: document.body,
	});

const warns = (wrapper: ReturnType<typeof mountControls>) =>
	wrapper
		.findAllComponents(AlertMessage)
		.some(
			(alert) =>
				alert.isVisible() &&
				textsOf('views.clipboard.unencryptedWarning').some((text) => alert.text().includes(text))
		);

describe('ClipboardControls', () => {
	test('la advertencia de sin cifrar está visible con la persistencia apagada', () => {
		expect(warns(mountControls(OFF))).toBe(true);
	});

	test('la advertencia de sin cifrar sigue visible con la persistencia prendida', () => {
		expect(warns(mountControls(ON))).toBe(true);
	});

	test('con la persistencia apagada los campos de retención están bloqueados', () => {
		const fields = mountControls(OFF).findAllComponents(NumberField);
		expect(fields).toHaveLength(2);
		for (const field of fields) expect(field.props('disabled')).toBe(true);
	});

	test('con la persistencia prendida los campos de retención se pueden editar', () => {
		const wrapper = mountControls(ON);
		for (const field of wrapper.findAllComponents(NumberField)) {
			expect(field.props('disabled')).toBe(false);
		}
		expect(wrapper.findComponent(SwitchToggle).props('disabled')).toBe(false);
	});

	test('hasta terminar de leer, y mientras guarda, todo va bloqueado', () => {
		for (const extra of [{ loaded: false }, { saving: true }]) {
			const wrapper = mountControls(ON, extra);
			expect(wrapper.findComponent(SwitchToggle).props('disabled')).toBe(true);
			for (const field of wrapper.findAllComponents(NumberField)) {
				expect(field.props('disabled')).toBe(true);
			}
		}
	});

	test('muestra los valores recibidos', () => {
		const wrapper = mountControls({ persist: true, retentionCount: 80, retentionDays: 0 });
		expect(wrapper.findComponent(SwitchToggle).props('modelValue')).toBe(true);
		const [count, days] = wrapper.findAllComponents(NumberField);
		expect(count.props('modelValue')).toBe(80);
		expect(days.props('modelValue')).toBe(0);
	});

	test('el interruptor avisa con update:persist', () => {
		const wrapper = mountControls(OFF);
		wrapper.findComponent(SwitchToggle).vm.$emit('update:modelValue', true);
		expect(wrapper.emitted('update:persist')).toEqual([[true]]);
	});

	test('cada campo de retención guarda al confirmar (change) y avisa por su evento', () => {
		const wrapper = mountControls(ON);
		const [count, days] = wrapper.findAllComponents(NumberField);
		count.vm.$emit('change', 60);
		days.vm.$emit('change', 0);
		expect(wrapper.emitted('update:retention-count')).toEqual([[60]]);
		expect(wrapper.emitted('update:retention-days')).toEqual([[0]]);
	});

	test('teclear (update:modelValue) en un campo de retención no guarda nada', () => {
		const wrapper = mountControls(ON);
		const [count, days] = wrapper.findAllComponents(NumberField);
		count.vm.$emit('update:modelValue', 1);
		days.vm.$emit('update:modelValue', 5);
		expect(wrapper.emitted('update:retention-count')).toBeUndefined();
		expect(wrapper.emitted('update:retention-days')).toBeUndefined();
	});

	test('la advertencia oculta con v-show no cuenta como visible', () => {
		// `isVisible()` sólo mira estilos si el nodo está en el documento.
		const wrapper = mount(ClipboardControls, {
			props: { settings: ON, saving: false, loaded: true },
			attachTo: document.body,
		});
		const alert = wrapper.findComponent(AlertMessage);
		expect(alert.isVisible()).toBe(true);
		(alert.element as HTMLElement).style.display = 'none';
		expect(alert.isVisible()).toBe(false);
		wrapper.unmount();
	});

	test('la fila del interruptor no deja un label for colgado', () => {
		const wrapper = mountControls(ON);
		const toggleRow = wrapper.findAllComponents(SettingRow)[0];
		expect(toggleRow.props('controlId')).toBeUndefined();
		expect(toggleRow.find('label[for]').exists()).toBe(false);
	});
});
