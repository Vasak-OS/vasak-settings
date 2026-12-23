mod audio;
mod commands;
mod logger;
mod structs;
mod tools;
mod utils;
mod wallpaper_cli;

use std::path::PathBuf;

use tauri::{Emitter, Manager};

/// Por dónde le llega a la página la sección que pidió una segunda invocación.
///
/// El mismo nombre está en `main.ts`; son los dos extremos del mismo aviso.
const EVENTO_IR_A_SECCION: &str = "vasak-settings:ir-a-seccion";

/// Where the translations live.
///
/// The i18n plugin only probes paths relative to the executable and the working
/// directory, and none of those exist once the binary is installed in /usr/bin —
/// which would leave a packaged build showing raw translation keys. Resolving it
/// here and passing it explicitly covers both the dev tree and the installed
/// location.
fn locales_dir() -> Option<String> {
    let candidates = [
        PathBuf::from("locales"),
        PathBuf::from("src-tauri/locales"),
        PathBuf::from("/usr/share/vasak-settings/locales"),
    ];

    candidates
        .into_iter()
        .find(|path| path.is_dir())
        .map(|path| path.to_string_lossy().into_owned())
}

/// Picks the startup language from the session locale, falling back to Spanish,
/// which is what the UI shipped with before it was translatable.
fn default_locale() -> String {
    let raw = std::env::var("LC_ALL")
        .or_else(|_| std::env::var("LC_MESSAGES"))
        .or_else(|_| std::env::var("LANG"))
        .unwrap_or_default();

    match raw.split(['_', '.', '@']).next().unwrap_or("") {
        "en" => "en".to_string(),
        _ => "es".to_string(),
    }
}

/// Cómo nombra el compositor a esta ventana.
const APP_ID: &str = "vasak-settings";

/// Le pide al escritorio que traiga esta ventana al frente.
///
/// En Wayland una aplicación **no puede** traerse sola al frente: es a
/// propósito, para que ninguna te robe el foco. `set_focus()` termina en un
/// `present()` de GTK que el compositor ignora sin un token de activación, y
/// una segunda invocación lanzada desde una terminal no tiene ninguno que pasar.
///
/// El único que puede es el compositor, y de todo el escritorio el único que le
/// habla es vasak-desktop. Así que se le pide a él, por `PresentApp`.
///
/// Va **sin esperar respuesta**: ese servicio no contesta ninguno de sus
/// métodos, y una llamada normal se quedaría colgada hasta que venciera el
/// plazo de D-Bus. Si el escritorio no está corriendo, no pasa nada: la ventana
/// ya navegó a la sección pedida, sólo que puede quedar detrás.
async fn pedir_al_frente() {
    let conexion = match zbus::Connection::session().await {
        Ok(c) => c,
        Err(e) => {
            eprintln!("[vasak-settings] sin bus de sesión para pedir el frente: {e}");
            return;
        }
    };

    let mensaje = zbus::message::Message::method("/org/vasak/os/Desktop", "PresentApp")
        .and_then(|b| b.destination("org.vasak.os.Desktop"))
        .and_then(|b| b.interface("org.vasak.os.Desktop"))
        .and_then(|b| b.with_flags(zbus::message::Flags::NoReplyExpected))
        // Y sin arrancarlo si no está: pedir una sección de la configuración no
        // tiene por qué encender el escritorio. `NoReplyExpected` no evita esa
        // activación, hace falta decirlo aparte.
        .and_then(|b| b.with_flags(zbus::message::Flags::NoAutoStart))
        .and_then(|b| b.build(&(APP_ID,)));

    match mensaje {
        Ok(mensaje) => {
            if let Err(e) = conexion.send(&mensaje).await {
                eprintln!("[vasak-settings] no se pudo pedir traer la ventana al frente: {e}");
            }
        }
        Err(e) => eprintln!("[vasak-settings] no se pudo armar el pedido de traer al frente: {e}"),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // `vasak-settings --wallpaper …` contesta y sale sin armar la aplicación:
    // ver `wallpaper_cli.rs`, que explica por qué tiene que ser antes.
    if let Some(code) = wallpaper_cli::run_from_args(std::env::args()) {
        std::process::exit(code);
    }

    tauri::Builder::default()
        // Una sola ventana de configuración.
        //
        // Sin esto, `vasak-settings appearance-panel` con la ventana ya abierta
        // arrancaba un proceso nuevo y apilaba una segunda ventana encima de la
        // primera: la sección pedida se abría, pero en otra ventana, y quedaban
        // dos configuraciones distintas sobre la misma máquina. Ahora la segunda
        // invocación no dibuja nada: le pasa la sección a la que ya está y la
        // trae al frente.
        //
        // No va antes que el diario a propósito, aunque la documentación del
        // plugin sugiera registrarlo primero: el diario instala el gancho de
        // pánico, y lo que se gana poniéndolo antes —que el segundo proceso
        // salga unos milisegundos más temprano— no compensa perder el rastro de
        // un pánico ocurrido justo ahí.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let Some(ventana) = app.get_webview_window("main") else {
                return;
            };

            // Traerla al frente primero: si la sección no es válida, la persona
            // igual pidió abrir la configuración y tiene que verla.
            //
            // `set_focus` se llama igual aunque en Wayland no alcance: en otros
            // compositores sí funciona, y no cuesta nada. Lo que hace el trabajo
            // acá es el pedido al escritorio de la línea siguiente.
            let _ = ventana.unminimize();
            let _ = ventana.show();
            let _ = ventana.set_focus();
            tauri::async_runtime::spawn(pedir_al_frente());

            if let Some(seccion) = commands::initial_section::seccion_pedida(argv) {
                let _ = ventana.emit(EVENTO_IR_A_SECCION, seccion);
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_config_manager::init())
        .plugin(tauri_plugin_system_fonts::init())
        .plugin(tauri_plugin_i18n_vsk::init_with_path(
            Some(default_locale()),
            locales_dir(),
        ))
        .plugin(tauri_plugin_vicons::init())
        .plugin(tauri_plugin_bluetooth_manager::init())
        .plugin(tauri_plugin_network_manager::init())
        .plugin(tauri_plugin_power_profiles::init())
        .plugin(tauri_plugin_display_manager::init())
        // El diario del sistema, con el nombre de esta aplicación. Va **primero**
        // de todos los plugins: instala el gancho de pánico, y un pánico mientras
        // arranca otro plugin es de los más probables y de los que menos rastro
        // dejan — sin esto sólo queda un volcado de núcleo sin símbolos.
        .plugin(tauri_plugin_vsk_journal::init())
        .plugin(tauri_plugin_vsk_contextual_menu::init())
        .invoke_handler(tauri::generate_handler![
            commands::actualizaciones::informe_de_actualizaciones,
            commands::actualizaciones::aviso_de_actualizaciones_activo,
            commands::actualizaciones::activar_aviso_de_actualizaciones,
            commands::actualizaciones::intervalo_de_comprobacion,
            commands::actualizaciones::poner_intervalo_de_comprobacion,
            commands::aplicaciones_por_defecto::candidatas_para,
            commands::aplicaciones_por_defecto::list_installed_apps,
            commands::aplicaciones_por_defecto::terminales_disponibles,
            commands::aplicaciones_por_defecto::aplicacion_por_defecto,
            commands::aplicaciones_por_defecto::definir_aplicacion,
            commands::aplicaciones_por_defecto::terminal_por_defecto,
            commands::aplicaciones_por_defecto::definir_terminal,
            commands::initial_section::initial_section,
            commands::clipboard::clipboard_read_text,
            commands::clipboard::clipboard_write_text,
            commands::system_info::get_system_info,
            commands::system_config::get_current_system_state,
            commands::system_config::set_system_config,
            commands::system_config::get_gtk_themes,
            commands::system_config::get_cursor_themes,
            commands::cursors::get_cursor_theme_preview,
            commands::cursors::get_cursor_state,
            commands::cursors::apply_cursor,
            commands::system_config::get_icon_packs,
            commands::system_config::get_icon_pack_icons,
            commands::system_config::get_official_wallpapers,
            commands::system_config::get_custom_wallpapers,
            commands::wallpaper_assets::allow_wallpaper_asset,
            commands::wallpaper_library::import_wallpaper,
            commands::wallpaper_library::get_library_wallpapers,
            commands::shortcuts::get_shortcuts,
            commands::shortcuts::save_shortcuts,
            commands::wayfire_ini::read_wayfire_section,
            commands::wayfire_ini::write_wayfire_section,
            commands::wayfire_ini::get_all_wayfire_sections,
            commands::wayfire_ini::replace_wayfire_section,
            commands::wayfire_plugins::get_wayfire_plugins,
            commands::wayfire_plugins::set_wayfire_plugin_enabled,
            commands::datetime::get_datetime_info,
            commands::datetime::list_timezones,
            commands::datetime::set_timezone,
            commands::datetime::set_ntp,
            commands::datetime::set_system_time,
            commands::datetime::set_local_rtc,
            commands::night_light_service::get_night_light_enabled,
            commands::night_light_service::set_night_light_enabled,
            commands::nitidez::nitidez_activa,
            commands::nitidez::fijar_nitidez,
            commands::game_mode::is_gamemode_available,
            commands::fastfetch::get_fastfetch_config,
            commands::fastfetch::set_fastfetch_logo,
            commands::fastfetch::set_fastfetch_config,
            commands::fastfetch::reset_fastfetch_config,
            commands::idle::get_idle_config,
            commands::idle::set_idle_config,
            commands::users::list_users,
            commands::users::create_user,
            commands::users::delete_user,
            commands::users::set_user_password,
            commands::users::set_user_real_name,
            commands::users::set_user_admin,
            commands::users::set_user_locked,
            commands::users::set_user_icon,
            commands::battery::get_battery_info,
            commands::audio::get_audio_volume,
            commands::audio::set_audio_volume,
            commands::audio::toggle_audio_mute,
            commands::audio::get_audio_devices,
            commands::audio::set_audio_device,
            commands::audio::get_audio_output_profiles,
            commands::audio::set_audio_output_profile_cmd,
            commands::audio::get_audio_input_volume,
            commands::audio::set_audio_input_volume,
            commands::audio::toggle_audio_input_mute,
            commands::audio::get_audio_input_devices,
            commands::audio::set_audio_input_device,
            commands::monitors::get_detected_monitors,
            commands::wallpaper_video::prepare_wallpaper_video,
            commands::wallpaper_video::wallpaper_thumbnail,
            commands::wallpaper_colors::wallpaper_pixels,
            commands::monitors::apply_monitor_layout,
            commands::language::get_available_locales,
            commands::language::get_installable_locales,
            commands::language::generate_locale,
            commands::language::get_current_locale,
            commands::language::set_system_locale,
            commands::language::get_available_keyboard_layouts,
            commands::language::get_available_keyboard_variants,
            commands::language::get_available_keyboard_switch_options,
            commands::language::set_keyboard_layouts,
            commands::language::get_keyboard_layouts_from_wayfire,
            commands::dav_discover::discover_dav,
            commands::mail_probe::test_mail_connection,
            commands::online_accounts::register_password_account,
            commands::online_accounts::list_providers,
            commands::online_accounts::set_provider_credentials,
            commands::online_accounts::clear_provider_credentials,
            commands::online_accounts::connect_oauth_account,
            commands::online_accounts::connect_nextcloud_account,
            commands::online_accounts::list_accounts,
            commands::online_accounts::remove_account,
            commands::online_accounts::account_manager_ping,
            commands::greeter::get_greeter_config,
            commands::greeter::set_greeter_config,
            commands::permissions::list_permissions,
            commands::permissions::list_blocked,
            commands::permissions::allow_blocked,
            commands::permissions::dismiss_blocked,
            commands::permissions::list_allowed,
            commands::permissions::revoke_blocked,
            commands::permissions::set_permission,
            commands::permissions::forget_permission,
            commands::permissions::list_connections,
            commands::permissions::list_domain_rules,
            commands::permissions::set_domain_rule,
            commands::permissions::read_firewall_log,
            commands::permissions::firewall_logging_enabled,
            commands::permissions::set_firewall_logging,
            commands::permissions::clear_firewall_log,
            commands::connect::connect_list_known_devices,
            commands::connect::connect_set_alias,
            commands::connect::connect_forget_device,
            commands::screen_time::screen_time,
            commands::screen_time::export_screen_time,
            commands::screen_time::clear_screen_time,
            commands::screen_time::screen_time_set_enabled,
            commands::screen_time::screen_time_enabled,
            commands::gamification::gamification,
            commands::gamification::set_gamification_enabled,
            commands::assistant::assistant_unit_state,
            commands::assistant::set_assistant_service_enabled,
            commands::assistant::restart_assistant_service,
            commands::assistant::assistant_status,
            commands::assistant::assistant_capabilities,
            commands::assistant::assistant_models,
            commands::assistant::assistant_has_provider_key,
            commands::assistant::assistant_has_provider_session,
            commands::assistant::set_assistant_provider_key,
            commands::assistant::set_assistant_provider,
            commands::assistant::get_assistant_provider,
            commands::assistant::set_assistant_scope,
            commands::assistant::get_assistant_scope,
            commands::assistant::assistant_provider_login,
            commands::assistant::assistant_memory_status,
            commands::assistant::set_assistant_memory_enabled,
            commands::assistant::clear_assistant_memory,
            commands::webkit::tune_webview,
        ])
        // One setup hook, not two: `Builder::setup` replaces whatever was
        // registered before it, so a second call silently threw the first away.
        .setup(|app| {
            // So a wayfire.ini edited by hand, or by another tool, reaches the
            // pages instead of being overwritten by what they still show.
            commands::wayfire_config::watch(app.handle().clone());

            // The phone service publishes signals when a device appears or
            // changes; without listening the Phones screen would only ever show
            // what was true when it was opened.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                commands::connect::watch_signals(handle).await;
            });

            // The firewall map is live: the daemon signals each new destination.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                commands::permissions::watch_connection_signals(handle).await;
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
