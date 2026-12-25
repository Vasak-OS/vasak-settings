<script setup lang="ts">
/**
 * «Portapapeles»: si el historial del portapapeles del escritorio se guarda en
 * disco y con qué retención (vasak-desktop#344).
 *
 * El estado por ítem (el historial, los fijados) vive en la base propia de
 * `vasak-desktop`; acá sólo se eligen los ajustes —si se persiste y la
 * retención—, que viven en `vasak.conf`. Guarda al tocar un control —no hay
 * botón de aplicar— y el escritorio reacciona en vivo: el config-manager emite
 * `config-changed` y `vasak-desktop` enciende, apaga o ajusta la persistencia
 * sin reiniciar.
 */
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import { AlertMessage, PageHeader, Panel } from '@vasakgroup/vue-libvasak';
import { onMounted } from 'vue';
import ClipboardControls from '@/components/clipboard/ClipboardControls.vue';
import { useClipboardSettings } from '@/composables/useClipboardSettings';

const { t } = useI18n();
const { settings, loaded, saving, error, load, setPersist, setRetentionCount, setRetentionDays } =
	useClipboardSettings();

onMounted(load);
</script>

<template>
	<div class="flex min-h-full min-w-0 flex-col gap-4 pb-4">
		<PageHeader
			size="lg"
			:eyebrow="t('sidebar.general')"
			:title="t('views.clipboard.title')"
			:description="t('views.clipboard.description')"
		/>

		<AlertMessage v-if="error" tone="error">{{ error }}</AlertMessage>

		<Panel as="section">
			<ClipboardControls
				:settings="settings"
				:saving="saving"
				:loaded="loaded"
				@update:persist="setPersist"
				@update:retention-count="setRetentionCount"
				@update:retention-days="setRetentionDays"
			/>
		</Panel>
	</div>
</template>
