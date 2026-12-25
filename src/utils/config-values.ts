/**
 * Leer del archivo de configuración lo que el plugin no tipa.
 *
 * La sección del escritorio lleva claves que son de otras aplicaciones —la
 * disposición de los widgets, la pausa del fondo en video— y el plugin las
 * declara como `unknown`: las transporta, no las conoce. Acá se convierten en
 * el tipo que la interfaz necesita.
 *
 * Se comprueba el tipo en lugar de afirmarlo con una aserción, que es lo que
 * había antes. El valor no viene de nuestro código: viene de un archivo que se
 * puede editar a mano, y ahí un `"si"` no es `true`. Con `as any` eso llegaba
 * hasta el interruptor, que quedaba prendido por ser una cadena no vacía.
 *
 * Vive aparte de las vistas para poder probarlo: importar una vista arrastra
 * Vue, el enrutador y el backend de Tauri.
 */

/** El booleano de una clave, o el valor de fábrica si no hay uno de verdad. */
export function configBoolean(value: unknown, fallback: boolean): boolean {
	return typeof value === 'boolean' ? value : fallback;
}

/**
 * La clave donde vive la carpeta propia de fondos (vasak-settings#148).
 *
 * Está en la sección `desktop`, que ya lleva las claves del fondo
 * (`wallpaper`, `pausevideoonbattery`). El escritorio lee **esta misma** clave
 * para listar las imágenes de la carpeta en su selector rápido: un solo
 * contrato entre los dos repositorios.
 */
export const WALLPAPER_FOLDER_KEY = 'wallpaperfolder';

/**
 * La carpeta propia de fondos guardada, o cadena vacía si no hay ninguna.
 *
 * El archivo se puede editar a mano, así que se comprueba el tipo en lugar de
 * afirmarlo: una clave que no es una cadena vale por «sin carpeta».
 */
export function readWallpaperFolder(config: unknown): string {
	const section =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).desktop as Record<string, unknown> | undefined)
			: undefined;
	const stored = section?.[WALLPAPER_FOLDER_KEY];
	return typeof stored === 'string' ? stored.trim() : '';
}

/** La clave del esquema de color, tal como se llama en el archivo. */
export const SCHEME_KEY = 'color-scheme';

/**
 * Las claves de estilo que la interfaz ya no escribe y quedaron en los archivos.
 *
 * `color_scheme` —con guión bajo— era lo que guardaba la vista del tema, y por
 * eso **elegir un esquema no cambiaba el esquema**: se escribía una clave nueva
 * que nadie lee y `color-scheme` se quedaba con el valor viejo.
 *
 * `primarycolor` era un control de «Color primario» que no hacía nada: nadie
 * leía esa clave en ningún repositorio. El color primario lo define el esquema,
 * así que el control se sacó en lugar de implementarlo.
 *
 * Hasta la versión 2.6.0 del plugin de configuración, las claves que su modelo
 * no conoce se borraban solas en cada lectura, así que esta basura no duraba.
 * Ahora se conservan —que es lo que salvó la disposición de los widgets—, así
 * que hay que sacarlas a propósito. Si no, quedan para siempre en el archivo de
 * quien haya tocado el tema alguna vez: una diciendo un esquema distinto del
 * que vale, la otra un color que no se aplica en ninguna parte.
 */
const DEAD_KEYS = ['color_scheme', 'primarycolor'];

/**
 * Deja escrito el esquema elegido, en la clave que se lee.
 *
 * Modifica la sección en lugar de devolver una nueva porque es lo que hace el
 * resto de la vista, que guarda la configuración entera que tiene cargada.
 */
export function writeScheme(style: Record<string, unknown>, id: string): void {
	style[SCHEME_KEY] = id;
}

/** Saca de la sección de estilo lo que la interfaz ya no escribe. */
export function clearStyle(style: Record<string, unknown>): void {
	for (const key of DEAD_KEYS) {
		delete style[key];
	}
}

/**
 * Si el registro del tiempo de pantalla está prendido.
 *
 * La sección `screen_time` no existe en el archivo hasta que alguien toca el
 * interruptor, y la clave ausente significa **apagado**: el registro de uso no
 * se enciende solo, se elige. El servicio de salud lee `screen_time.enabled` con
 * este mismo criterio al arrancar.
 */
export function readScreenTimeEnabled(config: unknown): boolean {
	const section =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).screen_time as Record<string, unknown> | undefined)
			: undefined;
	return configBoolean(section?.enabled, false);
}

/**
 * Deja la sección `screen_time` con el interruptor puesto.
 *
 * Conserva lo que ya hubiera en la sección: es compartida con lo que el servicio
 * guarde después, y reemplazarla entera borraría claves ajenas.
 */
export function writeScreenTimeEnabled(config: Record<string, unknown>, enabled: boolean): void {
	const previous = (config.screen_time as Record<string, unknown> | undefined) ?? {};
	config.screen_time = { ...previous, enabled };
}

/**
 * Si la gamificación está prendida.
 *
 * La sección `gamification` no existe en el archivo hasta que alguien toca el
 * interruptor, y la clave ausente significa **apagada**: no se enciende sola, se
 * elige. El servicio `vasak-gamification` lee `gamification.enabled` con este
 * mismo criterio al arrancar.
 */
export function readGamificationEnabled(config: unknown): boolean {
	const section =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).gamification as Record<string, unknown> | undefined)
			: undefined;
	return configBoolean(section?.enabled, false);
}

/**
 * Deja la sección `gamification` con el interruptor puesto, conservando lo que
 * ya hubiera: es compartida con lo que el servicio guarde después, y
 * reemplazarla entera borraría claves ajenas.
 */
export function writeGamificationEnabled(config: Record<string, unknown>, enabled: boolean): void {
	const previous = (config.gamification as Record<string, unknown> | undefined) ?? {};
	config.gamification = { ...previous, enabled };
}

/**
 * Si la galería puede mostrar el mini-mapa embebido de la ubicación de una foto
 * (vasak-gallery#98).
 *
 * La sección `gallery` no existe en el archivo hasta que alguien toca el
 * interruptor, y **la clave ausente significa apagado**: el mapa no se enciende
 * solo porque mostrarlo saca las coordenadas de la foto a un servidor de teselas,
 * y eso se elige. `vasak-gallery` lee `gallery.embed_map` con este mismo criterio
 * —el contrato es la sección, la clave y que ausente vale por apagado—, y su
 * valor de fábrica está en el skel de `vasak-desktop-settings`.
 */
export function readGalleryEmbedMap(config: unknown): boolean {
	const section =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).gallery as Record<string, unknown> | undefined)
			: undefined;
	return configBoolean(section?.embed_map, false);
}

/**
 * Deja la sección `gallery` con el interruptor del mini-mapa puesto, conservando
 * lo que ya hubiera: es compartida con otras claves de la galería, y
 * reemplazarla entera las borraría.
 */
export function writeGalleryEmbedMap(config: Record<string, unknown>, enabled: boolean): void {
	const previous = (config.gallery as Record<string, unknown> | undefined) ?? {};
	config.gallery = { ...previous, embed_map: enabled };
}

/**
 * Lo que el panel muestra y se puede apagar, en el orden en que aparece.
 *
 * Las primeras cinco son los indicadores de siempre; las cinco últimas se
 * sumaron con el panel configurable (`workspaces` y `windows` son píldoras
 * enteras; `networkName`, `volumeNumber` y `batteryNumber` son el detalle que
 * cada indicador muestra de más). Todas comparten la misma lectura tolerante
 * —la clave ausente vale por encendido— porque el escritorio las lee así.
 */
export const PANEL_INDICATORS = [
	'weather',
	'music',
	'transfer',
	'tray',
	'privacy',
	'keyboard',
	'workspaces',
	'windows',
	'networkName',
	'volumeNumber',
	'batteryNumber',
] as const;

export type PanelIndicator = (typeof PANEL_INDICATORS)[number];

export type PanelIndicators = Record<PanelIndicator, boolean>;

/**
 * Qué indicadores del panel están encendidos.
 *
 * La sección `panel` no existe en el archivo hasta que alguien apaga algo, así
 * que **la clave ausente significa «mostralo»**. El escritorio lee con este
 * mismo criterio; leerlo al revés haría que el panel muestre el indicador y la
 * pantalla de configuración diga que está apagado, en cada instalación nueva.
 */
export function readPanelIndicators(config: unknown): PanelIndicators {
	const section =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).panel as Record<string, unknown> | undefined)
			: undefined;

	const read = {} as PanelIndicators;
	for (const key of PANEL_INDICATORS) {
		read[key] = configBoolean(section?.[key], true);
	}
	return read;
}

/**
 * Deja la sección `panel` con los interruptores puestos.
 *
 * Conserva lo que no son interruptores: ahí viven claves de otras pantallas, y
 * reemplazar la sección entera las borraría.
 */
export function writePanelIndicators(
	config: Record<string, unknown>,
	values: PanelIndicators
): void {
	const previous = (config.panel as Record<string, unknown> | undefined) ?? {};
	config.panel = { ...previous, ...values };
}

/**
 * Una aplicación anclada al panel.
 *
 * Es lo que el escritorio necesita para dibujarla y lanzarla sin volver a leer
 * el `.desktop`: el identificador del archivo (`firefox.desktop`), el nombre
 * visible, el nombre del icono del tema y la línea de ejecución ya sin los
 * códigos de campo. El contrato es idéntico al del comando `list_installed_apps`
 * del backend y al que lee vasak-desktop.
 */
export interface PinnedApp {
	id: string;
	name: string;
	icon: string;
	exec: string;
}

/**
 * Las dos aplicaciones ancladas de siempre: Configuración y Archivos.
 *
 * Es lo que el panel ancló desde siempre, y lo que vale cuando `panel.pinned`
 * **no existe**. Los valores salen de los `.desktop` de las dos aplicaciones
 * (`vasak-settings.desktop` con `preferences-system`, `vasak-file-manager.desktop`
 * con `folder`); el nombre es el de respaldo —la pantalla lo reemplaza por el del
 * idioma de la sesión al sembrar, leyéndolo de `list_installed_apps`—.
 */
export const DEFAULT_PINNED: readonly PinnedApp[] = [
	{
		id: 'vasak-settings.desktop',
		name: 'Settings',
		icon: 'preferences-system',
		exec: 'vasak-settings',
	},
	{
		id: 'vasak-file-manager.desktop',
		name: 'File Manager',
		icon: 'folder',
		exec: 'vasak-file-manager',
	},
] as const;

/** Una entrada del archivo que tenga la forma de una app anclada. */
function isPinnedApp(value: unknown): value is PinnedApp {
	if (value === null || typeof value !== 'object') return false;
	const entry = value as Record<string, unknown>;
	return (
		typeof entry.id === 'string' &&
		typeof entry.name === 'string' &&
		typeof entry.icon === 'string' &&
		typeof entry.exec === 'string'
	);
}

/**
 * Las aplicaciones ancladas al panel.
 *
 * El contrato distingue **ausente** de **vacío**: si `panel.pinned` no es un
 * arreglo, se usan las dos de siempre (`DEFAULT_PINNED`); si lo es —aunque esté
 * vacío—, se usa exactamente esa lista. Por eso la copia de los defaults se
 * devuelve sólo cuando la clave no es un arreglo, no cuando el arreglo quedó sin
 * elementos: alguien que quitó todos sus anclados no quiere que le vuelvan a
 * aparecer los dos de fábrica.
 *
 * El archivo se puede editar a mano, así que cada entrada se comprueba en lugar
 * de afirmarse: las que no tienen la forma `{ id, name, icon, exec }` se
 * descartan, una por una, sin tirar las demás.
 */
export function readPanelPinned(config: unknown): PinnedApp[] {
	const stored = panelSection(config)?.pinned;
	if (!Array.isArray(stored)) {
		return DEFAULT_PINNED.map((app) => ({ ...app }));
	}
	return stored.filter(isPinnedApp).map((app) => ({
		id: app.id,
		name: app.name,
		icon: app.icon,
		exec: app.exec,
	}));
}

/**
 * Si la configuración ya trae una lista de anclados propia.
 *
 * Es lo que distingue «nunca personalizó» (la clave no es un arreglo: el panel
 * usa `DEFAULT_PINNED`) de «eligió su lista» (un arreglo, aunque esté vacío).
 * La pantalla lo consulta para no materializar los dos de fábrica al guardar un
 * cambio que no tocó los anclados: si lo hiciera, el usuario dejaría de recibir
 * cualquier cambio futuro de los predeterminados del escritorio.
 */
export function hasPanelPinned(config: unknown): boolean {
	return Array.isArray(panelSection(config)?.pinned);
}

/**
 * Deja la sección `panel` con la lista de anclados elegida.
 *
 * Se escribe siempre el arreglo —aunque esté vacío—, porque un arreglo presente
 * y vacío es justamente lo que lo distingue de «no personalizado nunca»: a
 * partir de que la persona toca los anclados, la lista es la que diga el archivo
 * y no los dos de fábrica. Conserva el resto de la sección `panel` (posición,
 * aspecto e indicadores), igual que el resto de los escritores.
 */
export function writePanelPinned(config: Record<string, unknown>, pinned: PinnedApp[]): void {
	const previous = (config.panel as Record<string, unknown> | undefined) ?? {};
	config.panel = {
		...previous,
		pinned: pinned.map((app) => ({
			id: app.id,
			name: app.name,
			icon: app.icon,
			exec: app.exec,
		})),
	};
}

/** Los cuatro lados donde puede quedar la barra de una ventana. */
export const BAR_POSITIONS = ['top', 'bottom', 'left', 'right'] as const;

export type BarPosition = (typeof BAR_POSITIONS)[number];

/** Arriba, que es donde estuvo siempre y donde la gente la busca. */
export const DEFAULT_BAR_POSITION: BarPosition = 'top';

/**
 * De qué lado va la barra de las ventanas, según `window.barPosition`.
 *
 * Lo lee el marco compartido de `@vasakgroup/vue-libvasak`, que es el que
 * dibuja la barra en todas las aplicaciones. Acá se lee con el **mismo**
 * criterio: cualquier cosa que no sea uno de los cuatro lados vale por arriba.
 * Leerlo distinto haría que esta pantalla diga una cosa y las ventanas hagan
 * otra, que es exactamente lo que pasó con el esquema de color.
 *
 * El archivo se puede editar a mano, así que el valor no viene de nuestro
 * código: se comprueba en lugar de afirmarlo con una aserción.
 */
export function readBarPosition(config: unknown): BarPosition {
	const section =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).window as Record<string, unknown> | undefined)
			: undefined;
	const stored = section?.barPosition;
	return BAR_POSITIONS.includes(stored as BarPosition)
		? (stored as BarPosition)
		: DEFAULT_BAR_POSITION;
}

/**
 * Deja la sección `window` con la posición elegida.
 *
 * Conserva lo que ya hubiera: es una sección compartida con lo que venga
 * después, y reemplazarla entera borraría claves ajenas. Lo mismo que hace
 * `writePanelIndicators`.
 */
export function writeBarPosition(config: Record<string, unknown>, position: BarPosition): void {
	const previous = (config.window as Record<string, unknown> | undefined) ?? {};
	config.window = { ...previous, barPosition: position };
}

/**
 * Cómo se dibujan los botones de ventana: los planos de siempre o los tres
 * círculos de macOS. Lo lee `WindowControls` de `@vasakgroup/vue-libvasak`
 * de `window.controlsStyle`.
 */
export const WINDOW_CONTROLS_STYLES = ['default', 'macos'] as const;

export type WindowControlsStyle = (typeof WINDOW_CONTROLS_STYLES)[number];

/**
 * De qué lado van: al final (minimizar, maximizar, cerrar) o invertidos al
 * principio como en macOS (cerrar, minimizar, maximizar). Lo lee
 * `WindowControls` de `window.controlsOrder`.
 */
export const WINDOW_CONTROLS_ORDERS = ['default', 'reversed'] as const;

export type WindowControlsOrder = (typeof WINDOW_CONTROLS_ORDERS)[number];

export interface WindowControlsPreference {
	style: WindowControlsStyle;
	order: WindowControlsOrder;
}

function windowSection(config: unknown): Record<string, unknown> | undefined {
	return config && typeof config === 'object'
		? ((config as Record<string, unknown>).window as Record<string, unknown> | undefined)
		: undefined;
}

/**
 * El estilo y el orden de los botones de ventana.
 *
 * Con el mismo criterio que la librería: lo que no sea uno de los valores
 * conocidos vale por el de siempre. Si esta pantalla leyera distinto, diría una
 * cosa y las ventanas harían otra.
 */
export function readWindowControls(config: unknown): WindowControlsPreference {
	const section = windowSection(config);
	const style = section?.controlsStyle;
	const order = section?.controlsOrder;
	return {
		style: WINDOW_CONTROLS_STYLES.includes(style as WindowControlsStyle)
			? (style as WindowControlsStyle)
			: 'default',
		order: WINDOW_CONTROLS_ORDERS.includes(order as WindowControlsOrder)
			? (order as WindowControlsOrder)
			: 'default',
	};
}

/** Deja la sección `window` con los botones elegidos, conservando lo demás. */
export function writeWindowControls(
	config: Record<string, unknown>,
	controls: WindowControlsPreference
): void {
	const previous = (config.window as Record<string, unknown> | undefined) ?? {};
	config.window = { ...previous, controlsStyle: controls.style, controlsOrder: controls.order };
}

/**
 * El grosor del borde de afuera —la ventana entera, el panel, el centro de
 * control y los emergentes del escritorio—: 1 px, 2 px o 3 px. Lo aplica el
 * config-manager desde `style.border.width`.
 */
export const WINDOW_BORDER_WIDTHS = ['normal', 'thick', 'heavy'] as const;

export type WindowBorderWidth = (typeof WINDOW_BORDER_WIDTHS)[number];

/** El color del borde de afuera: el del esquema o el de acento. */
export const WINDOW_BORDER_COLORS = ['scheme', 'accent'] as const;

export type WindowBorderColor = (typeof WINDOW_BORDER_COLORS)[number];

export interface WindowBorderPreference {
	width: WindowBorderWidth;
	color: WindowBorderColor;
}

/** El borde de afuera, con el mismo criterio que el config-manager. */
export function readWindowBorder(config: unknown): WindowBorderPreference {
	const style =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).style as Record<string, unknown> | undefined)
			: undefined;
	const border = style?.border as Record<string, unknown> | undefined;
	return {
		width: WINDOW_BORDER_WIDTHS.includes(border?.width as WindowBorderWidth)
			? (border?.width as WindowBorderWidth)
			: 'normal',
		color: border?.color === 'accent' ? 'accent' : 'scheme',
	};
}

/** Deja `style.border` con lo elegido, conservando lo demás de `style`. */
export function writeWindowBorder(
	config: Record<string, unknown>,
	border: WindowBorderPreference
): void {
	const style = (config.style as Record<string, unknown> | undefined) ?? {};
	const previous = (style.border as Record<string, unknown> | undefined) ?? {};
	config.style = { ...style, border: { ...previous, width: border.width, color: border.color } };
}

/**
 * Los cuatro lados donde puede quedar el panel del escritorio.
 *
 * Son los mismos que los de la barra de las ventanas, y por eso comparten el
 * tipo: son dos preferencias distintas —una mueve la barra de cada ventana, la
 * otra la barra del escritorio— con el mismo juego de valores.
 */
export const PANEL_POSITIONS = BAR_POSITIONS;

export type PanelPosition = BarPosition;

/** Arriba, que es donde el panel estuvo siempre y donde la gente lo busca. */
export const DEFAULT_PANEL_POSITION: PanelPosition = 'top';

/**
 * De qué lado va el panel, según `panel.position`.
 *
 * El escritorio lo lee dos veces con este mismo criterio —el backend para
 * anclar la superficie, la interfaz para acomodar los iconos—, y las dos
 * toleran que no diga nada. Leerlo distinto acá haría que esta pantalla muestre
 * un lado y el panel esté en otro.
 */
export function readPanelPosition(config: unknown): PanelPosition {
	const section =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).panel as Record<string, unknown> | undefined)
			: undefined;
	const stored = section?.position;
	return PANEL_POSITIONS.includes(stored as PanelPosition)
		? (stored as PanelPosition)
		: DEFAULT_PANEL_POSITION;
}

/**
 * Deja la sección `panel` con la posición elegida.
 *
 * Conserva lo que ya hubiera: en esa sección viven los interruptores de los
 * indicadores, y reemplazarla entera los apagaría todos.
 */
export function writePanelPosition(config: Record<string, unknown>, position: PanelPosition): void {
	const previous = (config.panel as Record<string, unknown> | undefined) ?? {};
	config.panel = { ...previous, position };
}

/**
 * El icono del botón de menú, según `panel.menuIcon` (vasak-desktop#263).
 *
 * Son nombres del tema de iconos del sistema. El escritorio acepta cualquier
 * nombre y cae a `start-here` si falta; esta pantalla ofrece estos.
 */
export const MENU_ICONS = [
	'start-here',
	'view-app-grid',
	'application-menu',
	'open-menu',
	'view-list-icons',
] as const;

export type MenuIcon = (typeof MENU_ICONS)[number];

export const DEFAULT_MENU_ICON: MenuIcon = 'start-here';

export function readMenuIcon(config: unknown): MenuIcon {
	const section =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).panel as Record<string, unknown> | undefined)
			: undefined;
	return MENU_ICONS.includes(section?.menuIcon as MenuIcon)
		? (section?.menuIcon as MenuIcon)
		: DEFAULT_MENU_ICON;
}

/** Conserva el resto de la sección `panel`, como `writePanelPosition`. */
export function writeMenuIcon(config: Record<string, unknown>, menuIcon: MenuIcon): void {
	const previous = (config.panel as Record<string, unknown> | undefined) ?? {};
	config.panel = { ...previous, menuIcon };
}

/**
 * El aspecto del panel: su tipo, su densidad y su animación.
 *
 * Son las claves que el escritorio lee en `panel-appearance.ts` (vasak-desktop):
 * el **contrato tiene que coincidir** —mismos valores, mismos nombres, mismos
 * valores de fábrica—, porque uno escribe y el otro dibuja. Se leen tolerante,
 * como la posición: un valor que no es de los conocidos cae al de fábrica, y la
 * escritura conserva el resto de la sección `panel` (posición e indicadores).
 */
export const PANEL_STYLES = ['pills', 'floating', 'bar', 'dock', 'trapezoid'] as const;

export type PanelStyle = (typeof PANEL_STYLES)[number];

/** Píldoras: es lo que el panel trae y lo que la gente ya conoce. */
export const DEFAULT_PANEL_STYLE: PanelStyle = 'pills';

export const PANEL_LAYOUTS = ['distributed', 'compact'] as const;

export type PanelLayout = (typeof PANEL_LAYOUTS)[number];

/** Distribuido, que es como estuvo la barra siempre. */
export const DEFAULT_PANEL_LAYOUT: PanelLayout = 'distributed';

export const PANEL_ANIMATIONS = ['off', 'stream', 'wave', 'sweep', 'reactor', 'beat'] as const;

export type PanelAnimation = (typeof PANEL_ANIMATIONS)[number];

/** Apagada: el panel no se mueve hasta que la persona lo pide. */
export const DEFAULT_PANEL_ANIMATION: PanelAnimation = 'off';

function panelSection(config: unknown): Record<string, unknown> | undefined {
	return config && typeof config === 'object'
		? ((config as Record<string, unknown>).panel as Record<string, unknown> | undefined)
		: undefined;
}

export function readPanelStyle(config: unknown): PanelStyle {
	const stored = panelSection(config)?.style;
	return PANEL_STYLES.includes(stored as PanelStyle) ? (stored as PanelStyle) : DEFAULT_PANEL_STYLE;
}

export function readPanelLayout(config: unknown): PanelLayout {
	const stored = panelSection(config)?.layout;
	return PANEL_LAYOUTS.includes(stored as PanelLayout)
		? (stored as PanelLayout)
		: DEFAULT_PANEL_LAYOUT;
}

export function readPanelAnimation(config: unknown): PanelAnimation {
	const stored = panelSection(config)?.animation;
	return PANEL_ANIMATIONS.includes(stored as PanelAnimation)
		? (stored as PanelAnimation)
		: DEFAULT_PANEL_ANIMATION;
}

/**
 * Si el panel se esconde solo y se revela al rozar el borde.
 *
 * La clave ausente vale por apagado: el panel no se esconde solo hasta que se
 * pide. El escritorio lee `panel.autohide` con este mismo criterio (sólo `true`
 * lo prende) para dejar la zona exclusiva en cero.
 */
export function readPanelAutohide(config: unknown): boolean {
	return panelSection(config)?.autohide === true;
}

/** El aspecto que esta pantalla guarda de una vez, conservando el resto de `panel`. */
export interface PanelAppearance {
	style: PanelStyle;
	layout: PanelLayout;
	animation: PanelAnimation;
	autohide: boolean;
}

/**
 * Deja la sección `panel` con el aspecto elegido.
 *
 * Conserva lo que ya hubiera —la posición, los interruptores de los indicadores
 * y cualquier otra clave viven en la misma sección—, igual que
 * `writePanelPosition`. Un `size` viejo que haya quedado de una versión anterior
 * se preserva tal cual: el escritorio lo ignora y esta pantalla ya no lo toca.
 */
export function writePanelAppearance(
	config: Record<string, unknown>,
	appearance: PanelAppearance
): void {
	const previous = (config.panel as Record<string, unknown> | undefined) ?? {};
	config.panel = {
		...previous,
		style: appearance.style,
		layout: appearance.layout,
		animation: appearance.animation,
		autohide: appearance.autohide,
	};
}

/**
 * El menú de inicio: su esqueleto y sus opciones.
 *
 * Son las claves que el escritorio lee para armar el menú (`vasak-desktop`): el
 * **contrato tiene que coincidir** —mismos valores, mismos nombres, mismos
 * valores de fábrica—, porque acá se escriben y allá se dibujan. Está escrito en
 * `menu-variants-spec.md`, que es la fuente de verdad de las dos puntas.
 *
 * Se lee tolerante, como el panel: un valor que no es de los conocidos cae al de
 * fábrica, y la escritura conserva el resto de la sección `menu` —entre otras,
 * `favorites`, que no se edita desde esta pantalla sino desde el menú contextual
 * de cada aplicación—. El archivo se puede editar a mano, así que el tipo se
 * comprueba en lugar de afirmarlo.
 */
export const MENU_VARIANTS = ['compact', 'classic', 'grid', 'favorites', 'tiles'] as const;

export type MenuVariant = (typeof MENU_VARIANTS)[number];

/** Compacto: es el menú que el escritorio trae y el que la gente ya conoce. */
export const DEFAULT_MENU_VARIANT: MenuVariant = 'compact';

export const MENU_WIDGETS = ['clock', 'music', 'weather', 'files', 'none'] as const;

export type MenuWidget = (typeof MENU_WIDGETS)[number];

/** El clima, que es lo que el hueco del menú mostró siempre. */
export const DEFAULT_MENU_WIDGET: MenuWidget = 'weather';

export const MENU_HEADERS = ['none', 'hero'] as const;

export type MenuHeader = (typeof MENU_HEADERS)[number];

/** Sin encabezado: el menú arranca por el buscador, como hasta ahora. */
export const DEFAULT_MENU_HEADER: MenuHeader = 'none';

export const MENU_SEARCH_POSITIONS = ['top', 'bottom'] as const;

export type MenuSearchPosition = (typeof MENU_SEARCH_POSITIONS)[number];

/** Arriba, que es donde el buscador estuvo siempre. */
export const DEFAULT_MENU_SEARCH_POSITION: MenuSearchPosition = 'top';

/**
 * El tamaño con que abre el menú: `normal` es el de hoy, `full` lo abre a
 * pantalla completa (overlay, estilo ChromeOS/Unity) y `compact` lo hace chico.
 * El tamaño real de la superficie lo fija el backend del applet (layer-shell);
 * acá sólo se guarda la elección. El contenido ya se adapta al tamaño recibido
 * con consultas de contenedor.
 */
export const MENU_DISPLAY_MODES = ['normal', 'full', 'compact'] as const;

export type MenuDisplayMode = (typeof MENU_DISPLAY_MODES)[number];

/** Normal: el tamaño con que el menú abrió siempre. */
export const DEFAULT_MENU_DISPLAY_MODE: MenuDisplayMode = 'normal';

/** La imagen del hero se ve entre el 0 y el 100 %. Sesenta por omisión: se nota sin tapar el texto. */
export const MIN_HEADER_STRENGTH = 0;
export const MAX_HEADER_STRENGTH = 100;
export const DEFAULT_HEADER_STRENGTH = 60;

/** Todo lo que esta pantalla lee y escribe del menú, de una vez. */
export interface MenuSettings {
	variant: MenuVariant;
	displayMode: MenuDisplayMode;
	widget: MenuWidget;
	showUser: boolean;
	showSessionActions: boolean;
	searchPosition: MenuSearchPosition;
	showPlaces: boolean;
	showFavorites: boolean;
	header: MenuHeader;
	headerImage: string;
	headerStrength: number;
	showGreeting: boolean;
	showWeather: boolean;
	/**
	 * Las rutas `.desktop` fijadas como favoritas. No se editan desde esta
	 * pantalla —se fijan y desfijan desde el menú contextual de cada aplicación—,
	 * pero se leen y se devuelven tal cual para no borrarlas al guardar el resto.
	 */
	favorites: string[];
}

function menuSection(config: unknown): Record<string, unknown> | undefined {
	return config && typeof config === 'object'
		? ((config as Record<string, unknown>).menu as Record<string, unknown> | undefined)
		: undefined;
}

/** La lista de favoritos del archivo, quedándose sólo con las cadenas. */
function readMenuFavorites(section: Record<string, unknown> | undefined): string[] {
	const stored = section?.favorites;
	return Array.isArray(stored)
		? stored.filter((item): item is string => typeof item === 'string')
		: [];
}

/** El porcentaje del hero acotado a [0, 100]; lo que no es número vale el de fábrica. */
function readHeaderStrength(section: Record<string, unknown> | undefined): number {
	const stored = section?.headerStrength;
	if (typeof stored !== 'number' || !Number.isFinite(stored)) return DEFAULT_HEADER_STRENGTH;
	return Math.min(MAX_HEADER_STRENGTH, Math.max(MIN_HEADER_STRENGTH, Math.round(stored)));
}

/**
 * Todo el aspecto del menú, leído tolerante.
 *
 * El escritorio lee cada clave con este mismo criterio. Leerlas distinto acá
 * haría que esta pantalla diga una cosa y el menú muestre otra.
 */
export function readMenuSettings(config: unknown): MenuSettings {
	const section = menuSection(config);
	const variant = section?.variant;
	const displayMode = section?.displayMode;
	const widget = section?.widget;
	const header = section?.header;
	const searchPosition = section?.searchPosition;
	const headerImage = section?.headerImage;

	return {
		variant: MENU_VARIANTS.includes(variant as MenuVariant)
			? (variant as MenuVariant)
			: DEFAULT_MENU_VARIANT,
		displayMode: MENU_DISPLAY_MODES.includes(displayMode as MenuDisplayMode)
			? (displayMode as MenuDisplayMode)
			: DEFAULT_MENU_DISPLAY_MODE,
		widget: MENU_WIDGETS.includes(widget as MenuWidget)
			? (widget as MenuWidget)
			: DEFAULT_MENU_WIDGET,
		showUser: configBoolean(section?.showUser, true),
		showSessionActions: configBoolean(section?.showSessionActions, true),
		searchPosition: MENU_SEARCH_POSITIONS.includes(searchPosition as MenuSearchPosition)
			? (searchPosition as MenuSearchPosition)
			: DEFAULT_MENU_SEARCH_POSITION,
		showPlaces: configBoolean(section?.showPlaces, false),
		showFavorites: configBoolean(section?.showFavorites, false),
		header: MENU_HEADERS.includes(header as MenuHeader)
			? (header as MenuHeader)
			: DEFAULT_MENU_HEADER,
		headerImage: typeof headerImage === 'string' ? headerImage : '',
		headerStrength: readHeaderStrength(section),
		showGreeting: configBoolean(section?.showGreeting, true),
		showWeather: configBoolean(section?.showWeather, true),
		favorites: readMenuFavorites(section),
	};
}

/**
 * Deja la sección `menu` con el aspecto elegido.
 *
 * Escribe **sólo las claves que esta pantalla edita** y conserva el resto de la
 * sección con `...previous`. En particular **no toca `favorites`**: se fija y
 * desfija desde el menú contextual de cada aplicación, no desde acá, así que
 * escribirlo desde el estado que esta pantalla leyó al abrir pisaría lo que se
 * haya fijado mientras tanto. Quien guarda debe pasar una configuración **recién
 * leída** (no la de la carga), porque `writeConfig` escribe el objeto tal cual,
 * sin releer ni fusionar el archivo.
 *
 * La intensidad del hero se vuelve a acotar al guardar: ni el control ni una
 * escritura a mano pueden dejar un valor fuera de rango en el archivo.
 */
export function writeMenuSettings(config: Record<string, unknown>, settings: MenuSettings): void {
	const previous = (config.menu as Record<string, unknown> | undefined) ?? {};
	config.menu = {
		...previous,
		variant: settings.variant,
		displayMode: settings.displayMode,
		widget: settings.widget,
		showUser: settings.showUser,
		showSessionActions: settings.showSessionActions,
		searchPosition: settings.searchPosition,
		showPlaces: settings.showPlaces,
		showFavorites: settings.showFavorites,
		header: settings.header,
		headerImage: settings.headerImage,
		headerStrength: Math.min(
			MAX_HEADER_STRENGTH,
			Math.max(MIN_HEADER_STRENGTH, Math.round(settings.headerStrength))
		),
		showGreeting: settings.showGreeting,
		showWeather: settings.showWeather,
	};
}

/**
 * La pantalla de bloqueo (sección `lock` de `vasak.conf`, vasak-session-manager#43).
 *
 * `vasak-session-manager` lee estas mismas claves con el mismo criterio tolerante
 * para armar el bloqueo; los valores por omisión reproducen la pantalla de hoy, y
 * la escritura conserva el resto de la sección por si en el futuro se suman
 * claves que esta pantalla no edita. El archivo se puede editar a mano, así que el
 * tipo se comprueba en lugar de afirmarlo.
 */
export const LOCK_CLOCK_FORMATS = ['auto', '12', '24'] as const;

export type LockClockFormat = (typeof LOCK_CLOCK_FORMATS)[number];

/** Según el idioma: el formato que el reloj mostró siempre. */
export const DEFAULT_LOCK_CLOCK_FORMAT: LockClockFormat = 'auto';

export const LOCK_CLOCK_SIZES = ['md', 'lg'] as const;

export type LockClockSize = (typeof LOCK_CLOCK_SIZES)[number];

/** Grande: el tamaño con que el reloj del bloqueo abrió siempre. */
export const DEFAULT_LOCK_CLOCK_SIZE: LockClockSize = 'lg';

export const LOCK_BACKGROUND_SOURCES = ['desktop', 'image', 'color'] as const;

export type LockBackgroundSource = (typeof LOCK_BACKGROUND_SOURCES)[number];

/** El fondo del escritorio, como hasta ahora. */
export const DEFAULT_LOCK_BACKGROUND_SOURCE: LockBackgroundSource = 'desktop';

/** Todo lo que esta pantalla lee y escribe del bloqueo, de una vez. */
export interface LockSettings {
	clockFormat: LockClockFormat;
	showDate: boolean;
	clockSize: LockClockSize;
	backgroundSource: LockBackgroundSource;
	backgroundImage: string;
	dimBackground: boolean;
	showMedia: boolean;
	showNotifications: boolean;
}

function lockSection(config: unknown): Record<string, unknown> | undefined {
	return config && typeof config === 'object'
		? ((config as Record<string, unknown>).lock as Record<string, unknown> | undefined)
		: undefined;
}

/** Un objeto anidado de la sección (`clock`, `background`), o vacío. */
function nested(
	section: Record<string, unknown> | undefined,
	key: string
): Record<string, unknown> {
	const value = section?.[key];
	return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/**
 * Todo el aspecto del bloqueo, leído tolerante.
 *
 * El bloqueo lee cada clave con este mismo criterio (`useLockConfig`). Leerlas
 * distinto acá haría que esta pantalla diga una cosa y el bloqueo muestre otra.
 */
export function readLockSettings(config: unknown): LockSettings {
	const section = lockSection(config);
	const clock = nested(section, 'clock');
	const background = nested(section, 'background');
	const size = clock.size;
	const source = background.source;
	const image = background.image;

	return {
		// La ausencia es "según el idioma"; sólo un booleano fuerza 12 o 24 h.
		clockFormat:
			typeof clock.hour12 === 'boolean' ? (clock.hour12 ? '12' : '24') : DEFAULT_LOCK_CLOCK_FORMAT,
		showDate: configBoolean(clock.date, true),
		clockSize: LOCK_CLOCK_SIZES.includes(size as LockClockSize)
			? (size as LockClockSize)
			: DEFAULT_LOCK_CLOCK_SIZE,
		backgroundSource: LOCK_BACKGROUND_SOURCES.includes(source as LockBackgroundSource)
			? (source as LockBackgroundSource)
			: DEFAULT_LOCK_BACKGROUND_SOURCE,
		backgroundImage: typeof image === 'string' ? image : '',
		dimBackground: configBoolean(background.dim, true),
		showMedia: configBoolean(section?.media, true),
		showNotifications: configBoolean(section?.notifications, true),
	};
}

/**
 * Deja la sección `lock` con el aspecto elegido, conservando el resto con
 * `...previous` en cada nivel. El formato "auto" borra `clock.hour12`: su
 * ausencia es justamente "según el idioma", y dejar un booleano forzaría un
 * formato. Quien guarda debe pasar una configuración recién leída, porque
 * `writeConfig` escribe el objeto tal cual, sin releer ni fusionar el archivo.
 */
export function writeLockSettings(config: Record<string, unknown>, settings: LockSettings): void {
	const previous = (config.lock as Record<string, unknown> | undefined) ?? {};
	const prevClock = (previous.clock as Record<string, unknown> | undefined) ?? {};
	const prevBackground = (previous.background as Record<string, unknown> | undefined) ?? {};

	const clock: Record<string, unknown> = {
		...prevClock,
		date: settings.showDate,
		size: settings.clockSize,
	};
	if (settings.clockFormat === 'auto') delete clock.hour12;
	else clock.hour12 = settings.clockFormat === '12';

	config.lock = {
		...previous,
		clock,
		background: {
			...prevBackground,
			source: settings.backgroundSource,
			image: settings.backgroundImage,
			dim: settings.dimBackground,
		},
		media: settings.showMedia,
		notifications: settings.showNotifications,
	};
}

// --- Prefijos del lanzador (sección `launcher.prefixes`, vasak-prism#85) ---

/**
 * Los siete prefijos del lanzador, tal como los nombra `vasak.conf`.
 *
 * Cuatro toman la consulta entera (`shell`, `web`, `emoji`, `kill`) y tres
 * acotan con una letra y un espacio (`apps`, `files`, `windows`). El `kill`
 * (vasak-prism#82) lista y cierra procesos y puertos. El lanzador
 * (`vasak-prism`) los lee de esta misma sección; esta pantalla sólo los edita.
 */
export interface LauncherPrefixes {
	shell: string;
	web: string;
	emoji: string;
	kill: string;
	apps: string;
	files: string;
	windows: string;
}

/** Las claves, en el orden en que la pantalla las muestra. */
export const LAUNCHER_PREFIX_KEYS = [
	'shell',
	'web',
	'emoji',
	'kill',
	'apps',
	'files',
	'windows',
] as const;

export type LauncherPrefixKey = (typeof LAUNCHER_PREFIX_KEYS)[number];

/**
 * Los de fábrica: los mismos que el lanzador usa cuando la clave falta, para
 * que esta pantalla muestre lo que de verdad está en efecto.
 */
export const DEFAULT_LAUNCHER_PREFIXES: LauncherPrefixes = {
	shell: '>',
	web: '?',
	emoji: ':',
	kill: '!',
	apps: 'a',
	files: 'f',
	windows: 'w',
};

function launcherPrefixesSection(config: unknown): Record<string, unknown> | undefined {
	const launcher =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).launcher as Record<string, unknown> | undefined)
			: undefined;
	return launcher && typeof launcher === 'object'
		? (launcher.prefixes as Record<string, unknown> | undefined)
		: undefined;
}

/**
 * El prefijo de una clave: el **primer carácter** de la cadena del archivo, o
 * el de fábrica.
 *
 * Se queda con el primer carácter y no con la cadena entera porque el lanzador
 * usa prefijos de un carácter: así la pantalla muestra lo que el lanzador va a
 * usar aunque el archivo, editado a mano, traiga algo más largo. No comprueba
 * que no choquen con los demás: esa regla vive en el lanzador (Rust), no acá.
 */
function readLauncherPrefix(
	section: Record<string, unknown> | undefined,
	key: LauncherPrefixKey
): string {
	const stored = section?.[key];
	if (typeof stored === 'string') {
		const first = [...stored][0];
		if (first && first.trim() !== '') return first;
	}
	return DEFAULT_LAUNCHER_PREFIXES[key];
}

/** Los prefijos del archivo, leídos tolerante; cada clave que falta, de fábrica. */
export function readLauncherPrefixes(config: unknown): LauncherPrefixes {
	const section = launcherPrefixesSection(config);
	return {
		shell: readLauncherPrefix(section, 'shell'),
		web: readLauncherPrefix(section, 'web'),
		emoji: readLauncherPrefix(section, 'emoji'),
		kill: readLauncherPrefix(section, 'kill'),
		apps: readLauncherPrefix(section, 'apps'),
		files: readLauncherPrefix(section, 'files'),
		windows: readLauncherPrefix(section, 'windows'),
	};
}

/**
 * Deja la sección `launcher.prefixes` con los prefijos elegidos.
 *
 * Conserva el resto de `launcher` y de `prefixes` con `...previous`, como el
 * resto de las pantallas: `writeConfig` escribe el objeto tal cual, sin releer
 * ni fusionar, así que quien guarda debe pasar una configuración recién leída.
 */
export function writeLauncherPrefixes(
	config: Record<string, unknown>,
	prefixes: LauncherPrefixes
): void {
	const launcher = (config.launcher as Record<string, unknown> | undefined) ?? {};
	const previous = (launcher.prefixes as Record<string, unknown> | undefined) ?? {};
	config.launcher = {
		...launcher,
		prefixes: {
			...previous,
			shell: prefixes.shell,
			web: prefixes.web,
			emoji: prefixes.emoji,
			kill: prefixes.kill,
			apps: prefixes.apps,
			files: prefixes.files,
			windows: prefixes.windows,
		},
	};
}

/**
 * Un fragmento de texto del lanzador: un disparador y el texto al que expande.
 *
 * En el archivo los fragmentos son un objeto disparador → texto
 * (`launcher.snippets`); acá se editan como una lista para poder agregar,
 * quitar y renombrar sin pelear con las claves de un objeto.
 */
export interface LauncherSnippet {
	trigger: string;
	expansion: string;
}

export type LauncherSnippets = LauncherSnippet[];

/** Sin fragmentos de fábrica: la lista arranca vacía y la llena quien quiera. */
export const DEFAULT_LAUNCHER_SNIPPETS: LauncherSnippets = [];

function launcherSnippetsSection(config: unknown): Record<string, unknown> | undefined {
	const launcher =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).launcher as Record<string, unknown> | undefined)
			: undefined;
	return launcher && typeof launcher === 'object'
		? (launcher.snippets as Record<string, unknown> | undefined)
		: undefined;
}

/**
 * Los fragmentos del archivo, leídos tolerante.
 *
 * Cada entrada cuyo valor es texto entra como un fragmento; las demás se
 * saltean, igual que hace el lanzador. Se ordenan por disparador para que la
 * lista sea estable: un objeto JSON no promete orden.
 */
export function readLauncherSnippets(config: unknown): LauncherSnippets {
	const section = launcherSnippetsSection(config);
	// Una lista pasa el `typeof === 'object'`, pero no es un objeto de
	// fragmentos: `Object.entries` la volvería disparadores «0», «1»… El lanzador
	// (Rust) también la rechaza con `as_object()`, así que acá se hace igual.
	if (!section || typeof section !== 'object' || Array.isArray(section)) return [];

	return Object.entries(section)
		.filter(([trigger, expansion]) => trigger.trim() !== '' && typeof expansion === 'string')
		.map(([trigger, expansion]) => ({ trigger, expansion: expansion as string }))
		.sort((a, b) => a.trigger.localeCompare(b.trigger));
}

/**
 * Deja la sección `launcher.snippets` con los fragmentos elegidos.
 *
 * Arma el objeto disparador → texto desde la lista: saltea los de disparador
 * vacío y, ante dos con el mismo disparador, gana el último (lo mismo que haría
 * un objeto). Conserva el resto de `launcher` con `...previous`, como el resto
 * de las pantallas; quien guarda debe pasar una configuración recién leída.
 */
export function writeLauncherSnippets(
	config: Record<string, unknown>,
	snippets: LauncherSnippets
): void {
	const launcher = (config.launcher as Record<string, unknown> | undefined) ?? {};
	// Sin prototipo: un disparador `__proto__` sobre un `{}` normal no crea una
	// propiedad propia y el fragmento se perdería al guardar. Con el prototipo
	// nulo, cualquier disparador se guarda como un dato más.
	const next: Record<string, string> = Object.create(null);
	for (const { trigger, expansion } of snippets) {
		const key = trigger.trim();
		if (key === '') continue;
		next[key] = expansion;
	}
	config.launcher = {
		...launcher,
		snippets: next,
	};
}

// --- Buscadores web del lanzador (sección `launcher.web`, vasak-prism#81) ---
/**
 * Los buscadores web que el lanzador (`vasak-prism`) resuelve al escribir una
 * búsqueda: cada uno es un *bang* —el disparador que se escribe tras `!`—, un
 * nombre y una URL con el marcador `%s` donde va la consulta ya codificada
 * (`https://example.com/buscar?q=%s`). Más el `default`: qué bang atiende lo
 * escrito sin bang.
 *
 * En el archivo (`launcher.web`) los buscadores son un objeto bang → `{name,
 * url}`; acá se editan como una **lista** para poder agregar, quitar y renombrar
 * el bang sin pelear con las claves de un objeto, igual que los fragmentos. El
 * lanzador los lee de las mismas claves; esta pantalla sólo los escribe.
 *
 * Las reglas de lectura replican las del lanzador (`proveedores/web.rs`): una
 * entrada con el bang vacío, con un espacio adentro, que choca con otra sin
 * distinguir mayúsculas, que no es un objeto, sin `url`, con la `url` vacía o
 * con un esquema que no es http(s) se saltea, y las demás quedan. Si al final no
 * queda ninguna —o la clave `searchers` falta—, se usan los de fábrica: la lista
 * nunca está vacía, para que la pantalla siempre tenga algo que editar y el
 * lanzador siempre tenga a quién preguntar.
 */
export interface LauncherSearcher {
	bang: string;
	name: string;
	url: string;
}

export interface LauncherWeb {
	default: string;
	searchers: LauncherSearcher[];
}

/** El marcador que el lanzador reemplaza por la consulta codificada. */
export const SEARCH_MARKER = '%s';

/** El bang que atiende lo escrito sin bang cuando el archivo no lo fija. */
const DEFAULT_SEARCHER_BANG = 'ddg';

/**
 * Los buscadores de fábrica: los mismos doce bangs y el mismo `ddg` por defecto
 * que el lanzador trae clavados, con el marcador `%s` explícito (el lanzador los
 * guarda sin él y pega la consulta al final, que es equivalente). Reflejan el
 * `launcher.web` del esquema skel de `vasak-desktop-settings`, como
 * `DEFAULT_LAUNCHER_PREFIXES` refleja `launcher.prefixes`. Van ordenados por
 * bang para que la lista sea estable.
 */
export const DEFAULT_LAUNCHER_SEARCHERS: LauncherSearcher[] = [
	{ bang: 'arch', name: 'Arch Wiki', url: 'https://wiki.archlinux.org/index.php?search=%s' },
	{ bang: 'aur', name: 'AUR', url: 'https://aur.archlinux.org/packages?K=%s' },
	{ bang: 'crates', name: 'crates.io', url: 'https://crates.io/search?q=%s' },
	{ bang: 'ddg', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
	{ bang: 'docs', name: 'docs.rs', url: 'https://docs.rs/releases/search?query=%s' },
	{ bang: 'g', name: 'Google', url: 'https://www.google.com/search?q=%s' },
	{ bang: 'gh', name: 'GitHub', url: 'https://github.com/search?q=%s' },
	{ bang: 'mdn', name: 'MDN', url: 'https://developer.mozilla.org/search?q=%s' },
	{ bang: 'npm', name: 'npm', url: 'https://www.npmjs.com/search?q=%s' },
	{ bang: 'w', name: 'Wikipedia', url: 'https://es.wikipedia.org/w/index.php?search=%s' },
	{ bang: 'wen', name: 'Wikipedia (en)', url: 'https://en.wikipedia.org/w/index.php?search=%s' },
	{ bang: 'yt', name: 'YouTube', url: 'https://www.youtube.com/results?search_query=%s' },
];

/** La configuración web de fábrica: los doce buscadores y el bang por defecto. */
export const DEFAULT_LAUNCHER_WEB: LauncherWeb = {
	default: DEFAULT_SEARCHER_BANG,
	searchers: DEFAULT_LAUNCHER_SEARCHERS,
};

/** Copias nuevas de los de fábrica, para no exponer el arreglo compartido. */
function factorySearchers(): LauncherSearcher[] {
	return DEFAULT_LAUNCHER_SEARCHERS.map((searcher) => ({ ...searcher }));
}

/** El orden del lanzador: comparación por código, no por locale, para igualarlo. */
function compareBang(a: string, b: string): number {
	if (a < b) return -1;
	if (a > b) return 1;
	return 0;
}

/** Una URL de búsqueda tiene que ser http(s): la fila termina abriendo el enlace. */
function isHttpUrl(url: string): boolean {
	const low = url.toLowerCase();
	return low.startsWith('http://') || low.startsWith('https://');
}

function launcherWebSection(config: unknown): Record<string, unknown> | undefined {
	const launcher =
		config && typeof config === 'object'
			? ((config as Record<string, unknown>).launcher as Record<string, unknown> | undefined)
			: undefined;
	return launcher && typeof launcher === 'object'
		? (launcher.web as Record<string, unknown> | undefined)
		: undefined;
}

/**
 * Un buscador leído de una entrada del objeto, o `null` si hay que saltearla.
 *
 * Replica el salteo del lanzador: bang vacío o con espacio, bang que choca con
 * otro ya tomado sin distinguir mayúsculas (`taken`), valor que no es objeto, o
 * `url` ausente/vacía/sin esquema http(s).
 */
function parseSearcher(key: string, value: unknown, taken: Set<string>): LauncherSearcher | null {
	const bang = key.trim();
	if (bang === '' || /\s/.test(bang)) return null;
	if (taken.has(bang.toLowerCase())) return null;
	if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
	const fields = value as Record<string, unknown>;
	const url = typeof fields.url === 'string' ? fields.url.trim() : '';
	if (url === '' || !isHttpUrl(url)) return null;
	const nameRaw = typeof fields.name === 'string' ? fields.name.trim() : '';
	return { bang, name: nameRaw === '' ? bang : nameRaw, url };
}

/**
 * Los buscadores del objeto `launcher.web.searchers`, leídos tolerante.
 *
 * Replica el salteo del lanzador y cae a los de fábrica cuando no queda ninguno
 * o la clave falta, así la pantalla nunca abre vacía. Ante dos bangs que sólo
 * difieren en mayúsculas gana el primero (el orden del objeto); el otro se saltea.
 */
export function readLauncherSearchers(
	section: Record<string, unknown> | undefined
): LauncherSearcher[] {
	const raw = section && typeof section === 'object' ? section.searchers : undefined;
	// Una lista pasa el `typeof === 'object'` pero no es un objeto bang → datos;
	// el lanzador la rechaza con `as_object()`, así que acá se hace igual.
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return factorySearchers();

	const list: LauncherSearcher[] = [];
	const taken = new Set<string>();
	for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
		const searcher = parseSearcher(key, value, taken);
		if (searcher === null) continue;
		taken.add(searcher.bang.toLowerCase());
		list.push(searcher);
	}
	if (list.length === 0) return factorySearchers();
	list.sort((a, b) => compareBang(a.bang, b.bang));
	return list;
}

/**
 * El bang por defecto, resuelto como el lanzador: si `default` nombra uno que
 * existe (sin distinguir mayúsculas) ese gana, con el bang tal cual quedó en la
 * lista; si no, `ddg` si está y, si no, el primero. La lista nunca está vacía.
 */
export function readLauncherDefault(
	section: Record<string, unknown> | undefined,
	searchers: LauncherSearcher[]
): string {
	const raw = section && typeof section === 'object' ? section.default : undefined;
	if (typeof raw === 'string') {
		const bang = raw.trim().toLowerCase();
		const found = searchers.find((searcher) => searcher.bang.toLowerCase() === bang);
		if (found) return found.bang;
	}
	const ddg = searchers.find((searcher) => searcher.bang.toLowerCase() === DEFAULT_SEARCHER_BANG);
	return ddg?.bang ?? searchers[0]?.bang ?? DEFAULT_SEARCHER_BANG;
}

/** La sección `launcher.web` entera: los buscadores y su bang por defecto. */
export function readLauncherWeb(config: unknown): LauncherWeb {
	const section = launcherWebSection(config);
	const searchers = readLauncherSearchers(section);
	return { default: readLauncherDefault(section, searchers), searchers };
}

/**
 * Deja la sección `launcher.web` con los buscadores elegidos.
 *
 * Arma el objeto bang → `{name, url}` desde la lista: saltea los de bang vacío
 * y, ante dos con el mismo bang, gana el último (lo mismo que haría un objeto).
 * Guarda los campos recortados. Conserva el resto de `launcher` con
 * `...previous`; quien guarda debe pasar una configuración recién leída.
 */
export function writeLauncherWeb(config: Record<string, unknown>, web: LauncherWeb): void {
	const launcher = (config.launcher as Record<string, unknown> | undefined) ?? {};
	// Sin prototipo: un bang `__proto__` sobre un `{}` normal no crearía una
	// propiedad propia y el buscador se perdería al guardar.
	const searchers: Record<string, { name: string; url: string }> = Object.create(null);
	for (const entry of web.searchers) {
		const bang = entry.bang.trim();
		if (bang === '') continue;
		searchers[bang] = { name: entry.name.trim(), url: entry.url.trim() };
	}
	config.launcher = {
		...launcher,
		web: {
			default: web.default.trim(),
			searchers,
		},
	};
}

/** El problema de un campo de un buscador, si lo hay. */
export type SearcherFieldIssue = 'empty' | 'whitespace' | 'duplicate' | 'scheme' | 'marker';

export interface SearcherIssues {
	bang?: SearcherFieldIssue;
	url?: SearcherFieldIssue;
}

/**
 * Valida la lista para avisar antes de guardar. Por entrada: el bang no puede
 * estar vacío, llevar un espacio —no se podría escribir— ni repetir otro bang
 * sin distinguir mayúsculas; la `url` no puede estar vacía, tiene que ser http(s)
 * y llevar el marcador `%s` donde va la consulta. Un bang vacío no cuenta como
 * repetición de otro vacío. El índice del resultado coincide con el de la lista.
 */
export function validateLauncherSearchers(searchers: LauncherSearcher[]): SearcherIssues[] {
	const seen = new Set<string>();
	return searchers.map((entry) => {
		const issues: SearcherIssues = {};
		const bang = entry.bang.trim();
		if (bang === '') issues.bang = 'empty';
		else if (/\s/.test(bang)) issues.bang = 'whitespace';
		else if (seen.has(bang.toLowerCase())) issues.bang = 'duplicate';
		if (issues.bang === undefined && bang !== '') seen.add(bang.toLowerCase());

		const url = entry.url.trim();
		if (url === '') issues.url = 'empty';
		else if (!isHttpUrl(url)) issues.url = 'scheme';
		else if (!url.includes(SEARCH_MARKER)) issues.url = 'marker';

		return issues;
	});
}

/** Hay algún error en la lista: deshabilita Aplicar hasta corregirlo. */
export function launcherSearchersHaveErrors(issues: SearcherIssues[]): boolean {
	return issues.some((issue) => issue.bang !== undefined || issue.url !== undefined);
}

/**
 * Dos configuraciones web son iguales campo a campo (mismo default, misma lista
 * en el mismo orden). Sirve para que la vista escriba `launcher.web` sólo cuando
 * el usuario la tocó: si no cambió, no se la pisa y queda en el archivo tal cual
 * estaba —incluso lo que la lectura normaliza o descarta—.
 */
export function launcherWebEquals(a: LauncherWeb, b: LauncherWeb): boolean {
	if (a.default !== b.default) return false;
	if (a.searchers.length !== b.searchers.length) return false;
	return a.searchers.every((searcher, index) => {
		const other = b.searchers[index];
		return (
			searcher.bang === other?.bang && searcher.name === other?.name && searcher.url === other?.url
		);
	});
}

/**
 * Codifica la consulta como el lanzador (`codificar` en `web.rs`): lo «sin
 * reservar» (`A-Za-z0-9-._~`) queda, el espacio va como `%20` y todo lo demás en
 * porcentaje byte a byte en hexadecimal mayúsculo. A mano, no con
 * `encodeURIComponent`, para igualar byte a byte lo que abre el lanzador.
 */
export function encodeSearchQuery(text: string): string {
	let out = '';
	for (const byte of new TextEncoder().encode(text)) {
		const unreserved =
			(byte >= 0x41 && byte <= 0x5a) ||
			(byte >= 0x61 && byte <= 0x7a) ||
			(byte >= 0x30 && byte <= 0x39) ||
			byte === 0x2d ||
			byte === 0x5f ||
			byte === 0x2e ||
			byte === 0x7e;
		if (unreserved) out += String.fromCodePoint(byte);
		else if (byte === 0x20) out += '%20';
		else out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
	}
	return out;
}

/**
 * Arma la URL final para una consulta de muestra, como el lanzador (`armar_url`):
 * reemplaza **todas** las apariciones de `%s` por la consulta codificada y, si no
 * hay ninguna, la pega al final. Sirve para la vista previa del editor.
 */
export function resolveSearchTemplate(template: string, query: string): string {
	const encoded = encodeSearchQuery(query);
	if (template.includes(SEARCH_MARKER)) return template.split(SEARCH_MARKER).join(encoded);
	return `${template}${encoded}`;
}
