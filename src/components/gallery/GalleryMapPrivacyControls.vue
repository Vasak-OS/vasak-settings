<script setup lang="ts">
/**
 * El mini-mapa embebido de la galería en «Privacidad y seguridad»
 * (vasak-gallery#98).
 *
 * Va acá, junto al tiempo de pantalla, porque es un ajuste de privacidad: con el
 * mapa encendido, el visor de fotos pide teselas a OpenStreetMap, y eso saca la
 * ubicación de cada foto que se abre a un servidor de un tercero. Apagado —como
 * viene de fábrica— el visor muestra las coordenadas y un enlace «ver en el
 * mapa», pero nunca sale a la red por su cuenta.
 *
 * El interruptor es un interruptor de verdad: apagarlo corta la salida a la red,
 * no sólo esconde algo. Por eso cumple el listón de esta pantalla —un control que
 * parece protección y no lo es, es peor que no tenerlo— y dice en el texto qué
 * pasa al encenderlo.
 */
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import { AlertMessage, Panel, SwitchToggle } from '@vasakgroup/vue-libvasak';
import { onMounted } from 'vue';
import { useGalleryMapSettings } from '@/composables/useGalleryMapSettings';

const { t } = useI18n();

const { enabled, saving, error, load, toggle } = useGalleryMapSettings();

onMounted(load);
</script>

<template>
	<div data-gallery-map-privacy>
		<Panel as="section">
			<header class="flex flex-col gap-1">
				<h2 class="text-lg font-medium text-tx-main">
					{{ t('views.privacySecurity.galleryMap.title') }}
				</h2>
				<p class="text-sm text-tx-muted">{{ t('views.privacySecurity.galleryMap.description') }}</p>
			</header>

			<AlertMessage v-if="error" tone="error">{{ error }}</AlertMessage>

			<div class="flex flex-wrap items-start justify-between gap-4">
				<div class="min-w-0 flex-1">
					<p class="text-sm font-medium text-tx-main">
						{{ t('views.privacySecurity.galleryMap.toggle') }}
					</p>
					<p class="text-sm text-tx-muted">{{ t('views.privacySecurity.galleryMap.toggleHint') }}</p>
				</div>
				<SwitchToggle
					:label="t('views.privacySecurity.galleryMap.toggle')"
					:model-value="enabled"
					:disabled="saving"
					@update:model-value="(value: boolean) => toggle(value)"
				/>
			</div>
		</Panel>
	</div>
</template>
