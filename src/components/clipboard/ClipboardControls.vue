<script lang="ts" setup>
/**
 * Los controles del historial del portapapeles: el interruptor de persistencia y
 * los dos límites de retención (cantidad y días).
 *
 * No lee ni escribe nada —de eso se ocupa `useClipboardSettings`—: recibe el
 * estado y avisa cuando cambia, para poder dibujarlo y probarlo sin tocar la
 * configuración.
 *
 * El aviso de que el historial se guarda **sin cifrar** está siempre a la vista,
 * no sólo cuando la persona ya prendió la persistencia: la decisión se toma al
 * mirar el interruptor, así que la advertencia tiene que estar antes y no
 * después (vasak-desktop#344, condición de la revisión de seguridad). Los campos
 * de retención van bloqueados mientras la persistencia esté apagada: sólo
 * aplican cuando se guarda en disco.
 */
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import {
	AlertMessage,
	ConfigSection,
	NumberField,
	SettingRow,
	SwitchToggle,
} from '@vasakgroup/vue-libvasak';
import { computed } from 'vue';
import {
	type ClipboardSettings,
	MAX_RETENTION_COUNT,
	MIN_RETENTION_COUNT,
	MIN_RETENTION_DAYS,
} from '@/utils/clipboard-settings';

const props = defineProps<{
	settings: ClipboardSettings;
	saving: boolean;
	/** Hasta que la lectura inicial termina, los controles van bloqueados: un
	 * cambio antes de leer podría quedar pisado por el resultado de esa lectura. */
	loaded: boolean;
}>();

const emit = defineEmits<{
	(event: 'update:persist', persist: boolean): void;
	(event: 'update:retention-count', count: number): void;
	(event: 'update:retention-days', days: number): void;
}>();

const { t } = useI18n();

/** Los campos de retención sólo tienen sentido cuando el historial se guarda. */
const retentionDisabled = computed(() => !props.loaded || props.saving || !props.settings.persist);
const controlsDisabled = computed(() => !props.loaded || props.saving);

/**
 * Cada control se lee de las props y avisa su cambio por evento en vez de mutar
 * la prop, porque el guardado es del padre.
 *
 * Los numéricos guardan en el evento `change` del `NumberField` (al confirmar la
 * edición), no en `update:modelValue` (que el campo emite en **cada tecla**, con
 * el valor sin acotar). Guardar por tecla pondría `saving` en true y
 * deshabilitaría el campo a mitad de tipeo —escribir «100» sobre «25» guardaría
 * «1» y cortaría la escritura—; `change` entrega el valor ya acotado una sola
 * vez. El interruptor sí avisa por `update:modelValue`: es un único acto.
 */
const persist = computed({
	get: () => props.settings.persist,
	set: (value: boolean) => emit('update:persist', value),
});
const retentionCount = computed({
	get: () => props.settings.retentionCount,
	set: (value: number) => emit('update:retention-count', value),
});
const retentionDays = computed({
	get: () => props.settings.retentionDays,
	set: (value: number) => emit('update:retention-days', value),
});
</script>

<template>
	<ConfigSection
		:title="t('views.clipboard.section')"
		:description="t('views.clipboard.sectionHint')"
	>
		<div class="flex flex-col gap-4">
			<AlertMessage tone="warning">{{ t('views.clipboard.unencryptedWarning') }}</AlertMessage>

			<!-- Sin `control-id`: `SwitchToggle` es un `<button role="switch">` que no
			     expone una prop `id`, así que un `for` apuntaría a nada. Su `label` ya
			     le da nombre accesible (aria-label en el botón). -->
			<SettingRow
				:label="t('views.clipboard.persist')"
				:description="t('views.clipboard.persistHint')"
			>
				<SwitchToggle
					:label="t('views.clipboard.persist')"
					:model-value="persist"
					:disabled="controlsDisabled"
					@update:model-value="(value: boolean) => (persist = value)"
				/>
			</SettingRow>

			<SettingRow
				:label="t('views.clipboard.retentionCount')"
				:description="t('views.clipboard.retentionCountHint')"
				control-id="clipboard-retention-count"
				:disabled="retentionDisabled"
			>
				<NumberField
					id="clipboard-retention-count"
					class="w-32"
					:model-value="retentionCount"
					:min="MIN_RETENTION_COUNT"
					:max="MAX_RETENTION_COUNT"
					:step="1"
					:disabled="retentionDisabled"
					:aria-label="t('views.clipboard.retentionCount')"
					@change="(value: number) => (retentionCount = value)"
				/>
			</SettingRow>

			<SettingRow
				:label="t('views.clipboard.retentionDays')"
				:description="t('views.clipboard.retentionDaysHint')"
				control-id="clipboard-retention-days"
				:disabled="retentionDisabled"
			>
				<NumberField
					id="clipboard-retention-days"
					class="w-32"
					:model-value="retentionDays"
					:min="MIN_RETENTION_DAYS"
					:step="1"
					:disabled="retentionDisabled"
					:aria-label="t('views.clipboard.retentionDays')"
					@change="(value: number) => (retentionDays = value)"
				/>
			</SettingRow>
		</div>
	</ConfigSection>
</template>
