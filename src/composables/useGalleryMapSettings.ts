/**
 * El interruptor del mini-mapa embebido de la galería (vasak-gallery#98), en
 * «Privacidad y seguridad».
 *
 * Persiste `gallery.embed_map` en `vasak.conf`, de donde la galería lo lee para
 * decidir si el visor arma el mini-mapa de la ubicación de la foto. Encenderlo
 * hace que la galería pida teselas a OpenStreetMap —la ubicación de cada foto
 * sale a la red—, así que es un ajuste de privacidad y vive donde se los busca.
 *
 * Lee al abrirse y escribe al tocar el interruptor; no vigila nada. La galería
 * reacciona en vivo: el config-manager emite `config-changed` al guardar.
 *
 * Relee el archivo justo antes de escribir, para no pisar lo que otra ventana
 * haya cambiado, y toca sólo la clave `embed_map`. Las dependencias entran por
 * parámetro para poder probarlo sin Tauri, como en `useWeatherUnitsSettings`.
 */

import { readConfig, type VSKConfig, writeConfig } from '@vasakgroup/plugin-config-manager';
import { ref } from 'vue';
import { readGalleryEmbedMap, writeGalleryEmbedMap } from '@/utils/config-values';

export interface GalleryMapDeps {
	read: () => Promise<VSKConfig | null>;
	write: (config: VSKConfig) => Promise<void>;
}

const defaultDeps: GalleryMapDeps = {
	read: readConfig,
	write: writeConfig,
};

export function useGalleryMapSettings(deps: Partial<GalleryMapDeps> = {}) {
	const { read, write } = { ...defaultDeps, ...deps };

	/** Antes de leer, apagado: nunca un interruptor que arranca encendido sin saberlo. */
	const enabled = ref(false);
	const loaded = ref(false);
	const saving = ref(false);
	const error = ref('');

	async function load(): Promise<void> {
		error.value = '';
		try {
			enabled.value = readGalleryEmbedMap(await read());
		} catch (err) {
			error.value = String(err);
		} finally {
			loaded.value = true;
		}
	}

	/**
	 * Deja escrito el interruptor, partiendo de lo que hay en disco.
	 *
	 * Relee y mezcla sobre `gallery` para no borrar otras claves de la sección ni
	 * pisar un cambio de otra ventana. Si falla, el interruptor vuelve a donde
	 * estaba: no se muestra un estado que no se guardó.
	 */
	async function toggle(value: boolean): Promise<void> {
		const previous = enabled.value;
		enabled.value = value;
		saving.value = true;
		error.value = '';
		try {
			const config = await read();
			if (!config) throw new Error('no se pudo leer la configuración');
			writeGalleryEmbedMap(config as unknown as Record<string, unknown>, value);
			await write(config);
		} catch (err) {
			enabled.value = previous;
			error.value = String(err);
		} finally {
			saving.value = false;
		}
	}

	return { enabled, loaded, saving, error, load, toggle };
}
