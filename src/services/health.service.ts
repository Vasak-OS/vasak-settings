import { invoke } from '@tauri-apps/api/core';
import type { GamificationProgress } from '@/utils/gamification';
import type { ScreenTimeReport } from '@/utils/screen-time';

export type { ScreenTimeReport } from '@/utils/screen-time';

/**
 * El tiempo de pantalla entre dos fechas (`AAAA-MM-DD`, las dos incluidas).
 *
 * Lo contesta el servicio de salud desde su caché; el backend le pega a cada
 * aplicación su icono y su nombre antes de devolverlo.
 */
export const screenTime = (from: string, to: string): Promise<ScreenTimeReport> =>
	invoke<ScreenTimeReport>('screen_time', { from, to });

/**
 * Exporta el tiempo de pantalla entre dos fechas a `path`, en `csv` o `json`.
 *
 * El backend le pide el contenido al servicio de salud y lo escribe en la ruta
 * que eligió quien usa el sistema; si falla, rechaza con el mensaje.
 */
export const exportScreenTime = (
	from: string,
	to: string,
	format: 'csv' | 'json',
	path: string
): Promise<void> => invoke<void>('export_screen_time', { from, to, format, path });

/** Borra todo el historial de tiempo de pantalla. No se puede deshacer. */
export const clearScreenTime = (): Promise<void> => invoke<void>('clear_screen_time');

/**
 * Prende o apaga el registro en el acto.
 *
 * La vista además persiste `screen_time.enabled` en `vasak.conf` con el plugin
 * de configuración: esto es lo que lo hace inmediato, sin esperar a que el
 * servicio relea el archivo.
 */
export const setScreenTimeEnabled = (enabled: boolean): Promise<void> =>
	invoke<void>('screen_time_set_enabled', { enabled });

/** Si el registro está prendido ahora mismo, según el servicio. */
export const screenTimeEnabled = (): Promise<boolean> => invoke<boolean>('screen_time_enabled');

/** El progreso de gamificación (XP, racha y logros) que lleva el servicio de salud. */
export const gamification = (): Promise<GamificationProgress> =>
	invoke<GamificationProgress>('gamification');

/**
 * Prende o apaga la gamificación en el acto.
 *
 * La vista además persiste `gamification.enabled` en `vasak.conf` con el plugin
 * de configuración: esto es lo que lo hace inmediato, sin esperar a que el
 * servicio relea el archivo. Mismo patrón que `setScreenTimeEnabled`.
 */
export const setGamificationEnabled = (enabled: boolean): Promise<void> =>
	invoke<void>('set_gamification_enabled', { enabled });
