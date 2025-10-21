<?php
/**
 * Plugin Name: Link Settings Plus
 * Description: すべての LinkControl 下部にカスタムUIを追加。コア改変なし。
 * Version: 0.2.1
 * Author: Webnist & ギャルル
 */

if ( ! defined( 'ABSPATH' ) ) exit;

add_action( 'enqueue_block_editor_assets', function () {
	$base = plugin_dir_url( __FILE__ );
	$path = plugin_dir_path( __FILE__ );

	// 統一されたエディタースクリプトを読み込み
	$js_file = $path . 'build/editor.js';
	if ( file_exists( $js_file ) ) {
		$asset_file = $path . 'build/editor.asset.php';
		$deps = [ 'wp-element', 'wp-components', 'wp-block-editor', 'wp-hooks', 'wp-compose' ];
		$ver = filemtime( $js_file );

		if ( file_exists( $asset_file ) ) {
			$asset_data = include $asset_file;
			$deps = $asset_data['dependencies'] ?? $deps;
			$ver = $asset_data['version'] ?? $ver;
		}

		wp_enqueue_script(
			'link-settings-plus-editor',
			$base . 'build/editor.js',
			$deps,
			$ver,
			true
		);

		// CSSも読み込み
		$css_file = $path . 'build/editor.css';
		if ( file_exists( $css_file ) ) {
			wp_enqueue_style(
				'link-settings-plus-editor',
				$base . 'build/editor.css',
				[],
				filemtime( $css_file )
			);
		}
	}
} );
