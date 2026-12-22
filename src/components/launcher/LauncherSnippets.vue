<script lang="ts" setup>
/**
 * Los fragmentos de texto del lanzador (`vasak-prism`), para editarlos.
 *
 * Edita la sección `launcher.snippets` de `vasak.conf`: un disparador y el
 * texto al que expande. El lanzador los lee de las mismas claves; esta pantalla
 * sólo los escribe. Al elegir uno con `;disparador`, el lanzador copia su texto
 * ya expandido.
 *
 * Es presentacional, como el resto de los controles: recibe la lista y avisa
 * cuando cambia. Quien lo usa (`LauncherView`) la lee y la guarda.
 *
 * Los fragmentos se editan como una **lista** y no como el objeto que son en el
 * archivo: así se puede agregar, quitar y renombrar el disparador sin pelear con
 * las claves de un objeto. La conversión a objeto —y el salteo de los de
 * disparador vacío— la hace `writeLauncherSnippets` al guardar.
 */
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import { ActionButton, ConfigSection, TextArea, TextInput } from '@vasakgroup/vue-libvasak';
import type { LauncherSnippets } from '@/utils/config-values';

const props = defineProps<{ modelValue: LauncherSnippets }>();
const emit = defineEmits<{ 'update:modelValue': [LauncherSnippets] }>();

const { t } = useI18n();

function setTrigger(index: number, trigger: string) {
	emit(
		'update:modelValue',
		props.modelValue.map((snippet, i) => (i === index ? { ...snippet, trigger } : snippet))
	);
}

function setExpansion(index: number, expansion: string) {
	emit(
		'update:modelValue',
		props.modelValue.map((snippet, i) => (i === index ? { ...snippet, expansion } : snippet))
	);
}

function add() {
	emit('update:modelValue', [...props.modelValue, { trigger: '', expansion: '' }]);
}

function remove(index: number) {
	emit(
		'update:modelValue',
		props.modelValue.filter((_, i) => i !== index)
	);
}
</script>

<template>
	<ConfigSection
		:title="t('views.launcher.snippets.title')"
		:description="t('views.launcher.snippets.description')"
	>
		<div class="flex flex-col gap-4">
			<p class="text-sm text-tx-muted">{{ t('views.launcher.snippets.placeholdersHint') }}</p>

			<p v-if="modelValue.length === 0" class="text-sm text-tx-muted">
				{{ t('views.launcher.snippets.empty') }}
			</p>

			<ul v-else class="flex flex-col gap-3">
				<li
					v-for="(snippet, index) in modelValue"
					:key="index"
					class="flex flex-col gap-2 rounded-corner-m border border-ui-border bg-ui-surface/70 p-3"
				>
					<div class="flex items-center gap-2">
						<TextInput
							class="w-48"
							:model-value="snippet.trigger"
							:aria-label="t('views.launcher.snippets.triggerLabel')"
							:placeholder="t('views.launcher.snippets.triggerPlaceholder')"
							autocapitalize="none"
							:spellcheck="false"
							@update:model-value="(value: string) => setTrigger(index, value)"
						/>
						<ActionButton
							variant="secondary"
							size="sm"
							icon="list-remove"
							:label="t('views.launcher.snippets.remove')"
							@click="remove(index)"
						/>
					</div>
					<TextArea
						:model-value="snippet.expansion"
						:rows="2"
						:aria-label="t('views.launcher.snippets.expansionLabel')"
						:placeholder="t('views.launcher.snippets.expansionPlaceholder')"
						@update:model-value="(value: string) => setExpansion(index, value)"
					/>
				</li>
			</ul>

			<ActionButton
				variant="secondary"
				size="sm"
				icon="list-add"
				class="w-fit"
				:label="t('views.launcher.snippets.add')"
				@click="add"
			/>
		</div>
	</ConfigSection>
</template>
