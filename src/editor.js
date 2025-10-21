// src/editor.js - Link Settings Plus 統一版
import { addFilter } from '@wordpress/hooks';
import { createHigherOrderComponent } from '@wordpress/compose';
import { Fragment, useEffect, useState, createPortal } from '@wordpress/element';
import { InspectorControls } from '@wordpress/block-editor';
import { PanelBody, SelectControl, Button } from '@wordpress/components';
import './editor.scss';

/* === Step 1: リンク個別管理用の属性を追加 === */
addFilter('blocks.registerBlockType', 'link-settings-plus/add-attrs', (settings) => {
	if (!settings.attributes) return settings;
	return {
		...settings,
		attributes: {
			...(settings.attributes || {}),
			_lspLinks: { type: 'object', default: {} }, // リンクごとの設定を保存
		},
	};
});

// RichTextでのリアルタイム属性適用
addFilter(
	'blocks.BlockEdit',
	'link-settings-plus/rich-text-format',
	createHigherOrderComponent((BlockEdit) => {
		return (props) => {
			const { attributes, clientId } = props;
			const { _lspLinks } = attributes;

			// RichTextコンポーネント内のリンクに属性を追加
			useEffect(() => {
				if (_lspLinks && Object.keys(_lspLinks).length > 0) {
					const timer = setTimeout(() => {
						try {
							const blockElement = document.querySelector(`[data-block="${clientId}"]`);
							if (blockElement) {
								const links = blockElement.querySelectorAll('a');
								links.forEach((link, linkIndex) => {
									const href = link.getAttribute('href');
									const linkText = link.textContent.trim();

									if (href) {
										// ユニークIDを生成
										const uniqueId = `${href}#${linkText}#${linkIndex}`;

										// ユニークIDで完全一致を試行
										let linkSettings = _lspLinks[uniqueId];

										// ユニークIDで一致しない場合、元のURLで試行（後方互換性）
										if (!linkSettings) {
											linkSettings = _lspLinks[href];
										}

										// 完全一致しない場合、部分一致を試行
										if (!linkSettings) {
											for (const [savedId, settings] of Object.entries(_lspLinks)) {
												const parts = savedId.split('#');
												const savedUrl = parts[0];
												const savedText = parts[1] || '';
												const savedIndex = parseInt(parts[2]) || 0;

												// URLとテキストとインデックスが一致する場合
												if (href === savedUrl && linkText === savedText && linkIndex === savedIndex) {
													linkSettings = settings;
													break;
												}
												// URLのみ一致する場合（フォールバック）
												else if (href.includes(savedUrl) || savedUrl.includes(href)) {
													linkSettings = settings;
													break;
												}
											}
										}

										if (linkSettings && linkSettings.icon) {
											link.setAttribute('data-icon', linkSettings.icon);
										}
									}
								});
							}
						} catch (error) {
							if (window?.lspDebug?.verbose) {
								console.warn('[LSP] Error applying attributes in editor:', error);
							}
						}
					}, 100);

					return () => clearTimeout(timer);
				}
			}, [_lspLinks, clientId]);

			return createElement(BlockEdit, props);
		};
	}, 'withLinkIconAttributes')
);

/* === Step 2: 改善されたポップオーバー検出とUI注入 === */
const withLinkSettingsPlus = createHigherOrderComponent(
	(BlockEdit) => (props) => {
		const { isSelected, attributes, setAttributes, clientId } = props;
		const [popoverEl, setPopoverEl] = useState(null);
		const [mountNode, setMountNode] = useState(null);
		const [isAutoExpanded, setIsAutoExpanded] = useState(false);
		const [linkEditMode, setLinkEditMode] = useState(false);
		const [currentLinkUrl, setCurrentLinkUrl] = useState('');
		const [currentLinkSettings, setCurrentLinkSettings] = useState({ icon: '' });

		// リンク編集モードの検出
		useEffect(() => {
			if (!isSelected) {
				setLinkEditMode(false);
				setIsAutoExpanded(false);
				return;
			}

			const detectLinkEditMode = () => {
				// LinkControlの編集モードを複数の方法で検出
				const linkControl = document.querySelector('.block-editor-link-control');

				if (!linkControl) {
					setLinkEditMode(false);
					setIsAutoExpanded(false);
					return;
				}

				// 方法1: 入力フィールドの存在と表示状態をチェック
				const linkInput = document.querySelector('.block-editor-link-control__search-input input');
				const hasVisibleInput = linkInput && linkInput.offsetParent !== null;

				// 方法2: 編集ツールの非存在をチェック（通常表示時に表示される）
				const linkTools = document.querySelector('.block-editor-link-control__tools');
				const hasNoTools = !linkTools;

				// 方法3: CSS クラスによる判定
				const hasEditClass = linkControl.querySelector('.block-editor-link-control__search-input');

				// 編集モード = 入力フィールドが表示されており、かつツールが非表示
				const isInEditMode = hasVisibleInput && hasNoTools && hasEditClass;

				// デバッグログ（開発時のみ）
				if (window.lspDebug?.verbose) {
					console.log('[LSP] Edit mode detection:', {
						hasVisibleInput,
						hasNoTools,
						hasEditClass,
						isInEditMode,
						currentMode: linkEditMode
					});
				}

				if (isInEditMode) {
					const wasEditMode = linkEditMode;
					setLinkEditMode(true);

					// 編集モードに入った場合はUIを非表示に
					if (!wasEditMode) {
						setIsAutoExpanded(false);
					}
				} else {
					const wasEditMode = linkEditMode;
					setLinkEditMode(false);

					// 編集モードから通常表示モードに戻った場合は自動展開
					if (wasEditMode) {
						setTimeout(() => setIsAutoExpanded(true), 200);
					}
				}
			};

			// 初回チェック
			const initialTimer = setTimeout(detectLinkEditMode, 100);

			// DOM変更を監視してリンク編集モードを検出
			const observer = new MutationObserver(detectLinkEditMode);
			observer.observe(document.body, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['class', 'style']
			});

			return () => {
				clearTimeout(initialTimer);
				observer.disconnect();
			};
		}, [isSelected, linkEditMode]);

		// シンプルなURL管理 - 適用時に取得
		useEffect(() => {
			try {
				if (!isSelected || !popoverEl) {
					setCurrentLinkUrl('');
					setCurrentLinkSettings({ icon: '' });
					return;
				}

				// リンクが選択された時点でURLを検出

				// 複数の方法で現在選択されているリンクを特定
				let selectedLink = null;
				let detectedUrl = null;

				// 方法1: 境界属性付きリンクを探す
				selectedLink = document.querySelector('a[data-rich-text-format-boundary="true"]');
				if (selectedLink) {
					const hrefValue = getLinkHrefValue(selectedLink);
					if (hrefValue) {
						detectedUrl = hrefValue;
					}
				}

				// 方法2: 現在のカーソル位置から最も近いリンクを探す
				if (!detectedUrl) {
					const selection = window.getSelection();
					if (selection.rangeCount > 0) {
						const range = selection.getRangeAt(0);
						let node = range.startContainer;

						// テキストノードの場合、親要素を取得
						if (node.nodeType === Node.TEXT_NODE) {
							node = node.parentElement;
						}

						// 現在のノードまたは親ノードでリンクを探す
						while (node && node !== document.body) {
							if (node.tagName === 'A') {
								const hrefValue = getLinkHrefValue(node);
								if (hrefValue) {
									selectedLink = node;
									detectedUrl = hrefValue;
									break;
								}
							}
							node = node.parentElement;
						}
					}
				}

				// 方法3: 現在のブロック内で最後にクリックされたリンクを探す
				if (!detectedUrl && clientId) {
					const blockElement = document.querySelector(`[data-block="${clientId}"]`);
					if (blockElement) {
						// フォーカスされたリンクを探す
						const focusedLink = blockElement.querySelector('a:focus');
						if (focusedLink) {
							const hrefValue = getLinkHrefValue(focusedLink);
							if (hrefValue) {
								selectedLink = focusedLink;
								detectedUrl = hrefValue;
							}
						}
					}
				}

				if (detectedUrl && selectedLink) {
					// 同じURLの複数リンクを区別するためのユニークIDを生成
					const linkText = selectedLink.textContent.trim();
					const siblingLinks = selectedLink.parentElement
						? Array.from(selectedLink.parentElement.querySelectorAll('a'))
						: [];
					const linkIndex = siblingLinks.indexOf(selectedLink);
					const uniqueId = `${detectedUrl}#${linkText}#${linkIndex >= 0 ? linkIndex : 0}`;

					setCurrentLinkUrl(uniqueId);
					const existingSettings = getStoredSettingsForId(uniqueId);
					setCurrentLinkSettings(existingSettings || { icon: '' });
					return;
				}

				// iframe内のリンクも検索（複数リンク対応）
				const editorIframe = document.querySelector('iframe[name="editor-canvas"]');
				if (editorIframe) {
					try {
						const iframeDoc = editorIframe.contentDocument || editorIframe.contentWindow.document;
						if (iframeDoc) {
							let iframeSelectedLink = null;

							// 方法1: iframe内の境界属性付きリンクを探す
							const iframeBoundaryLink = iframeDoc.querySelector('a[data-rich-text-format-boundary="true"]');
							if (iframeBoundaryLink) {
								const hrefValue = getLinkHrefValue(iframeBoundaryLink);
								if (hrefValue) {
									iframeSelectedLink = iframeBoundaryLink;
									detectedUrl = hrefValue;
								}
							}

							// 方法2: iframe内のカーソル位置から探す
							if (!detectedUrl) {
								const iframeSelection = iframeDoc.getSelection();
								if (iframeSelection.rangeCount > 0) {
									const iframeRange = iframeSelection.getRangeAt(0);
									let iframeNode = iframeRange.startContainer;

									// テキストノードの場合、親要素を取得
									if (iframeNode.nodeType === Node.TEXT_NODE) {
										iframeNode = iframeNode.parentElement;
									}

									// 現在のノードまたは親ノードでリンクを探す
									while (iframeNode && iframeNode !== iframeDoc.body) {
										if (iframeNode.tagName === 'A') {
											const hrefValue = getLinkHrefValue(iframeNode);
											if (hrefValue) {
												iframeSelectedLink = iframeNode;
												detectedUrl = hrefValue;
												break;
											}
										}
										iframeNode = iframeNode.parentElement;
									}
								}
							}

							// 方法3: フォーカスされたリンクを探す
							if (!detectedUrl) {
								const focusedIframeLink = iframeDoc.querySelector('a:focus');
								if (focusedIframeLink) {
									const hrefValue = getLinkHrefValue(focusedIframeLink);
									if (hrefValue) {
										iframeSelectedLink = focusedIframeLink;
										detectedUrl = hrefValue;
									}
								}
							}

							// 方法4: 現在のブロック内のリンクを探す（フォールバック）
							if (!detectedUrl && clientId) {
								const blockLinks = iframeDoc.querySelectorAll(`[data-block="${clientId}"] a[href]`);
								Array.from(blockLinks).some((link, idx) => {
									const linkHref = getLinkHrefValue(link);
									if (linkHref &&
										!link.href.includes('wp-admin') &&
										!link.href.includes('javascript:') &&
										link.textContent.trim() !== '') {
										iframeSelectedLink = link;
										detectedUrl = linkHref;
										return true;
									}
									return false;
								});
							}

							if (detectedUrl && iframeSelectedLink) {
								// 同じURLの複数リンクを区別するためのユニークIDを生成
								const linkText = iframeSelectedLink.textContent.trim();
								const siblingLinks = iframeSelectedLink.parentElement
									? Array.from(iframeSelectedLink.parentElement.querySelectorAll('a'))
									: [];
								const linkIndex = siblingLinks.indexOf(iframeSelectedLink);
								const uniqueId = `${detectedUrl}#${linkText}#${linkIndex >= 0 ? linkIndex : 0}`;

								setCurrentLinkUrl(uniqueId);
								const existingSettings = getStoredSettingsForId(uniqueId);
								setCurrentLinkSettings(existingSettings || { icon: '' });
								return;
							}
						}
					} catch (error) {
					}
				}

				// URLが検出できない場合
				setCurrentLinkUrl('');
				setCurrentLinkSettings({ icon: '' });
			} catch (error) {
				if (window?.lspDebug?.verbose) {
					console.error('[LSP] Error in URL management useEffect:', error);
				}
			}
		}, [isSelected, popoverEl]);

		// リアルタイムリンク選択検出
		useEffect(() => {
			if (!isSelected || !popoverEl) {
				return;
			}

			let timeoutId;
			let observer;

			const detectCurrentLink = () => {
				try {
					let selectedLink = null;
					let detectedUrl = null;

					// 方法1: 境界属性付きリンクを優先
					selectedLink = document.querySelector('a[data-rich-text-format-boundary="true"]');
					if (selectedLink) {
						const hrefValue = getLinkHrefValue(selectedLink);
						if (hrefValue) {
							detectedUrl = hrefValue;
						}
					}

					// 方法2: iframe内の境界属性付きリンクも確認
					if (!detectedUrl) {
						const editorIframe = document.querySelector('iframe[name="editor-canvas"]');
						if (editorIframe) {
							try {
								const iframeDoc = editorIframe.contentDocument || editorIframe.contentWindow.document;
								if (iframeDoc) {
									const iframeBoundaryLink = iframeDoc.querySelector('a[data-rich-text-format-boundary="true"]');
									if (iframeBoundaryLink) {
										const hrefValue = getLinkHrefValue(iframeBoundaryLink);
										if (hrefValue) {
											selectedLink = iframeBoundaryLink;
											detectedUrl = hrefValue;
										}
									}
								}
							} catch (error) {
								// CORS制限でアクセスできない場合はスキップ
							}
						}
					}

					if (detectedUrl && selectedLink) {
						// ユニークIDを生成
						const linkText = selectedLink.textContent.trim();
						const siblingLinks = selectedLink.parentElement
							? Array.from(selectedLink.parentElement.querySelectorAll('a'))
							: [];
						const linkIndex = siblingLinks.indexOf(selectedLink);
						const uniqueId = `${detectedUrl}#${linkText}#${linkIndex >= 0 ? linkIndex : 0}`;

						// 現在のURLと異なる場合のみ更新
						if (uniqueId !== currentLinkUrl) {
							setCurrentLinkUrl(uniqueId);

							// 既存の設定があるかチェック
							const existingSettings =
								(attributes._lspLinks && attributes._lspLinks[uniqueId]) ||
								(attributes._lspLinks && attributes._lspLinks[detectedUrl]) ||
								null;
							setCurrentLinkSettings(existingSettings || { icon: '' });
						}
					}
				} catch (error) {
					if (window?.lspDebug?.verbose) {
						console.error('[LSP] Error in real-time link detection:', error);
					}
				}
			};

			// 初回検出
			timeoutId = setTimeout(detectCurrentLink, 100);

			// DOM変更を監視（境界属性の追加/削除を検出）
			observer = new MutationObserver((mutations) => {
				let shouldDetect = false;
				mutations.forEach((mutation) => {
					if (mutation.type === 'attributes' &&
						mutation.attributeName === 'data-rich-text-format-boundary') {
						shouldDetect = true;
					}
					if (mutation.type === 'childList') {
						// リンク要素の追加/削除をチェック
						const hasLinkChanges = Array.from(mutation.addedNodes).some(node =>
							node.nodeType === 1 && (node.tagName === 'A' || node.querySelector?.('a'))
						) || Array.from(mutation.removedNodes).some(node =>
							node.nodeType === 1 && (node.tagName === 'A' || node.querySelector?.('a'))
						);
						if (hasLinkChanges) shouldDetect = true;
					}
				});

				if (shouldDetect) {
					clearTimeout(timeoutId);
					timeoutId = setTimeout(detectCurrentLink, 50);
				}
			});

			// メインドキュメントを監視
			observer.observe(document.body, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['data-rich-text-format-boundary']
			});

			// iframe内も監視（可能な場合）
			const editorIframe = document.querySelector('iframe[name="editor-canvas"]');
			if (editorIframe) {
				try {
					const iframeDoc = editorIframe.contentDocument || editorIframe.contentWindow.document;
					if (iframeDoc) {
						const iframeObserver = new MutationObserver((mutations) => {
							let shouldDetect = false;
							mutations.forEach((mutation) => {
								if (mutation.type === 'attributes' &&
									mutation.attributeName === 'data-rich-text-format-boundary') {
									shouldDetect = true;
								}
							});
							if (shouldDetect) {
								clearTimeout(timeoutId);
								timeoutId = setTimeout(detectCurrentLink, 50);
							}
						});

						iframeObserver.observe(iframeDoc.body, {
							childList: true,
							subtree: true,
							attributes: true,
							attributeFilter: ['data-rich-text-format-boundary']
						});

						return () => {
							clearTimeout(timeoutId);
							observer?.disconnect();
							iframeObserver?.disconnect();
						};
					}
				} catch (error) {
					// CORS制限でアクセスできない場合はメインドキュメントのみ監視
				}
			}

			return () => {
				clearTimeout(timeoutId);
				observer?.disconnect();
			};
		}, [isSelected, popoverEl, currentLinkUrl, attributes._lspLinks]);

		// 改善されたポップオーバー検出ロジック
		useEffect(() => {
			if (!isSelected) {
				setPopoverEl(null);
				return;
			}

			let timeoutId;
			let observer;

			const findPopover = () => {
				// より確実なセレクター順序で検索
				const selectors = [
					'.block-editor-link-control', // 最も確実
					'.block-editor-url-popover .components-popover__content',
					'.block-editor-format-toolbar__link-control',
					'.components-popover__content:has(.block-editor-link-control)',
				];

				for (const selector of selectors) {
					try {
						const element = document.querySelector(selector);
						if (element && element.offsetParent !== null) { // 表示されているかチェック
							return element.closest('.components-popover__content') || element;
						}
					} catch (e) {
						// :has() セレクターが未対応の場合はスキップ
						continue;
					}
				}
				return null;
			};

			const updatePopover = () => {
				const found = findPopover();
				if (found !== popoverEl) {
					setPopoverEl(found);
				}
			};

			// 初回検索（少し遅延させて安定化）
			timeoutId = setTimeout(updatePopover, 100);

			// DOM変更を監視
			observer = new MutationObserver((mutations) => {
				let shouldUpdate = false;
				mutations.forEach((mutation) => {
					if (mutation.type === 'childList') {
						// LinkControl関連の要素が追加/削除された場合
						const hasLinkControl = Array.from(mutation.addedNodes).some(node =>
							node.nodeType === 1 && (
								node.classList?.contains('block-editor-link-control') ||
								node.querySelector?.('.block-editor-link-control')
							)
						);
						if (hasLinkControl) shouldUpdate = true;
					}
				});
				if (shouldUpdate) {
					clearTimeout(timeoutId);
					timeoutId = setTimeout(updatePopover, 50);
				}
			});

			observer.observe(document.body, {
				childList: true,
				subtree: true,
				attributes: false // パフォーマンス向上
			});

			return () => {
				clearTimeout(timeoutId);
				observer?.disconnect();
			};
		}, [isSelected, popoverEl]);

		// 専用マウントポイントの管理（残骸防止）
		useEffect(() => {
			if (!popoverEl) {
				setMountNode(null);
				return;
			}

			// 既存のマウントポイントをクリーンアップ
			const existingMount = popoverEl.querySelector('.lsp-mount');
			if (existingMount) {
				existingMount.remove();
			}

			// 新しいマウントポイントを作成
			const mount = document.createElement('div');
			mount.className = 'lsp-mount';
			mount.setAttribute('data-lsp-version', '0.3.0');
			popoverEl.appendChild(mount);
			setMountNode(mount);

			return () => {
				if (mount && mount.parentNode) {
					mount.parentNode.removeChild(mount);
				}
			};
		}, [popoverEl]);

		// 共通UI コンポーネント
		const ExtraUI = ({ isPopover = false }) => {
			const [localIcon, setLocalIcon] = useState('');
			const [hasChanges, setHasChanges] = useState(false);
			const [isExpanded, setIsExpanded] = useState(false);

			const getLinkHrefValue = (link) => {
				if (!link) {
					return '';
				}
				const attr = link.getAttribute ? link.getAttribute('href') : '';
				const trimmedAttr = attr ? attr.trim() : '';
				return trimmedAttr || link.href || '';
			};

			const isValidAbsoluteHref = (absoluteHref) => {
				if (!absoluteHref) {
					return false;
				}
				return !absoluteHref.includes('wp-admin') && !absoluteHref.startsWith('javascript:');
			};

			const createLinkKey = (link, indexOverride = null) => {
				if (!link) {
					return null;
				}

				const href = getLinkHrefValue(link);
				const absoluteHref = link.href || href;
				if (!href || !isValidAbsoluteHref(absoluteHref)) {
					return null;
				}

				const siblings = link.parentElement
					? Array.from(link.parentElement.querySelectorAll('a'))
					: [];
				const computedIndex = siblings.indexOf(link);
				const index =
					typeof indexOverride === 'number' && indexOverride >= 0
						? indexOverride
						: computedIndex;
				const safeIndex = index >= 0 ? index : 0;
				const linkText = (link.textContent || '').trim();
				return {
					href,
					uniqueId: `${href}#${linkText}#${safeIndex}`,
					text: linkText,
					index: safeIndex,
				};
			};

			const extractHrefFromId = (id) => (id ? id.split('#')[0] : '');

			const getStoredSettingsForId = (id) => {
				const map = attributes._lspLinks || {};
				const baseHref = extractHrefFromId(id);
				return map[id] || map[baseHref] || null;
			};


			// 現在のリンク設定を同期・復元
			useEffect(() => {
				// URLが変わった時は必ずリセット
				const stored = currentLinkUrl
					? getStoredSettingsForId(currentLinkUrl)
					: null;

				if (stored && stored.icon !== localIcon) {
					setLocalIcon(stored.icon);
					setHasChanges(false);
					return;
				}

				if (!stored && localIcon !== '') {
					setLocalIcon('');
					setHasChanges(false);
				}
			}, [currentLinkUrl, attributes._lspLinks]);

			// 自動展開の制御（通常表示モード時に展開）
			useEffect(() => {
				if (isPopover && isAutoExpanded && !linkEditMode) {
					setIsExpanded(true);
				} else if (linkEditMode) {
					setIsExpanded(false);
				}
			}, [isPopover, isAutoExpanded, linkEditMode]);

			const handleIconChange = (value) => {
				setLocalIcon(value);
				setHasChanges(true);
			};

			const displayUrl = extractHrefFromId(currentLinkUrl);

			const applyChanges = () => {
				try {

					// 適用時に最新のURL取得を試行
					let targetUrl = extractHrefFromId(currentLinkUrl);
					let selectedLinkElement = null;
					let selectedLinkKey = currentLinkUrl
						? { href: targetUrl, uniqueId: currentLinkUrl }
						: null;

					if (!targetUrl) {

						try {
							// 方法1: まず境界属性付きリンクを優先的に探す
							const boundaryLink = document.querySelector('a[data-rich-text-format-boundary="true"]');
							const key = createLinkKey(boundaryLink);
							if (key) {
								selectedLinkElement = boundaryLink;
								selectedLinkKey = key;
								targetUrl = key.href;
								setCurrentLinkUrl(key.uniqueId);
							}
						} catch (e) {
							if (window?.lspDebug?.verbose) {
								console.warn('[LSP] Error in boundary link detection:', e);
							}
						}
					}

					if (!targetUrl) {
						// 方法2: 現在のブロック内のリンクを検索（clientIdを使用）

						// 複数の方法でブロック要素を取得
						let currentBlockElement = null;

						// 方法1: clientIdを使用（実際のブロック要素を取得）
						if (clientId) {
							// エディター内の実際のブロック要素を取得
							const blockSelectors = [
								`#block-${clientId}`,
								`.wp-block[data-block="${clientId}"]`,
								`.block-editor-block-list__block[data-block="${clientId}"]`,
								`[id="block-${clientId}"]`
							];

							for (const selector of blockSelectors) {
								currentBlockElement = document.querySelector(selector);
								if (currentBlockElement) {
									break;
								}
							}

							if (!currentBlockElement) {
							}
						}

						// 方法2: is-selectedクラス
						if (!currentBlockElement) {
							currentBlockElement = document.querySelector('.is-selected.wp-block');
						}

						// 方法3: 選択されたブロック（別のセレクター）
						if (!currentBlockElement) {
							currentBlockElement = document.querySelector('.block-editor-block-list__block.is-selected');
						}

						if (currentBlockElement) {
							const blockLinks = currentBlockElement.querySelectorAll('a');

							// ブロック内のリンクをログ出力（デバッグ時のみ）
							if (window.lspDebug?.verbose) {
								blockLinks.forEach((link, index) => {
									console.log(`[LSP] Block Link ${index}:`, {
										href: link.href,
										text: link.textContent,
										html: link.outerHTML.substring(0, 150)
									});
								});
							}

							// 最初の有効なリンクを使用
							let foundKey = null;
							blockLinks.forEach((link, index) => {
								if (foundKey) {
									return;
								}
								const key = createLinkKey(link, index);
								if (key) {
									foundKey = key;
									selectedLinkElement = link;
								}
							});

							if (foundKey) {
								selectedLinkKey = foundKey;
								targetUrl = foundKey.href;
								setCurrentLinkUrl(foundKey.uniqueId);
							}
						} else {
						}

						// フォールバック: iframe内のエディターコンテンツを検索
						if (!targetUrl) {

							// エディターiframeを取得
							const editorIframe = document.querySelector('iframe[name="editor-canvas"]');

							if (editorIframe) {
								try {
									const iframeDoc = editorIframe.contentDocument || editorIframe.contentWindow.document;

									if (iframeDoc) {
										// iframe内のリンクを検索
										const iframeLinks = iframeDoc.querySelectorAll('a[href]');

										// iframe内のリンクを詳しく調査（デバッグ時のみ）
										if (window.lspDebug?.verbose) {
											iframeLinks.forEach((link, index) => {
												console.log(`[LSP] Iframe Link ${index}:`, {
													href: link.href,
													text: link.textContent,
													html: link.outerHTML.substring(0, 150)
												});
											});
										}

										// 最初の有効なリンクを使用
										let iframeKey = null;
										iframeLinks.forEach((link, index) => {
											if (iframeKey) {
												return;
											}
											const key = createLinkKey(link, index);
											if (key) {
												iframeKey = key;
												selectedLinkElement = link;
											}
										});

										if (iframeKey) {
											selectedLinkKey = iframeKey;
											targetUrl = iframeKey.href;
											setCurrentLinkUrl(iframeKey.uniqueId);
										}
									}
								} catch (error) {
									if (window?.lspDebug?.verbose) {
										console.warn('[LSP] Cannot access iframe content (CORS):', error);
									}
								}
							}

							// フォールバック: メインドキュメントでも検索
							if (!targetUrl) {
								const editorContentSelectors = [
									'.block-editor-writing-flow',
									'.block-editor-block-list__layout',
									'.wp-block-post-content',
									'.editor-styles-wrapper'
								];

								let editorContent = null;
								for (const selector of editorContentSelectors) {
									editorContent = document.querySelector(selector);
									if (editorContent) {
										break;
									}
								}

								if (editorContent) {
									const contentLinks = editorContent.querySelectorAll('a[href]');

									// 最初の有効なコンテンツリンクを使用
									for (const link of contentLinks) {
										if (link.href &&
											!link.href.includes('wp-admin') &&
											!link.href.includes('javascript:') &&
											!link.href.includes('#') &&
											link.textContent.trim() !== '') {
											targetUrl = link.href;
											setCurrentLinkUrl(targetUrl);
											break;
										}
									}
								}
							}

							// 最終フォールバック: 全体検索
							if (!targetUrl) {
								const allLinks = document.querySelectorAll('a[href]');

								// 光ファイバーケーブルのリンクを優先的に探す
								for (const link of allLinks) {
									if (link.href && link.href.includes('光ファイバーケーブル')) {
										targetUrl = link.href;
										setCurrentLinkUrl(targetUrl);
										break;
									}
								}
							}
						}
					}

					if (!targetUrl) {
						// 方法3: LinkControl内の入力フィールドを探す（管理画面URLを除外）
						const allInputs = document.querySelectorAll('input');

						for (const input of allInputs) {
							const value = input.value?.trim();
							if (value && (
								value.startsWith('http://') ||
								value.startsWith('https://') ||
								(value.startsWith('/') && !value.includes('wp-admin'))
							) && !value.includes('wp-admin')) {
								// wp-adminを含むURLは除外
								targetUrl = value;
								setCurrentLinkUrl(targetUrl);
								break;
							}
						}
					}


					if (!targetUrl) {
						// デバッグ情報を詳しく出力（デバッグ時のみ）
						if (window.lspDebug?.verbose) {
							// LinkControl内の入力フィールドを詳しく調査
							const linkControl = document.querySelector('.block-editor-link-control');
							if (linkControl) {
								const inputs = linkControl.querySelectorAll('input, textarea');
								inputs.forEach((input, i) => {
									console.log(`[LSP] Input ${i}:`, {
										value: input.value,
										placeholder: input.placeholder,
										className: input.className,
										type: input.type,
										id: input.id
									});
								});
							}
						}


						console.warn('[LSP] No URL found - asking for manual input');
						const manualUrl = prompt(
							'リンクのURLを入力してください:\n\n' +
							'例: https://example.com',
							''
						);

						if (!manualUrl || !manualUrl.trim()) {
							alert('URLが入力されませんでした。操作をキャンセルします。');
							return;
						}

						targetUrl = manualUrl.trim();
					}

					// ユニークIDを生成（複数リンク対応）
					let finalTargetUrl = targetUrl;

					// 現在選択されているリンク要素を取得してユニークIDを生成
					try {
						let selectedLinkElement = null;

						// 境界属性付きリンクを優先
						selectedLinkElement = document.querySelector('a[data-rich-text-format-boundary="true"]');

						// iframe内も確認
						if (!selectedLinkElement) {
							const editorIframe = document.querySelector('iframe[name="editor-canvas"]');
							if (editorIframe) {
								const iframeDoc = editorIframe.contentDocument || editorIframe.contentWindow.document;
								if (iframeDoc) {
									selectedLinkElement = iframeDoc.querySelector('a[data-rich-text-format-boundary="true"]');
								}
							}
						}

						if (selectedLinkElement && selectedLinkElement.href === targetUrl) {
							const linkText = selectedLinkElement.textContent.trim();
							const linkIndex = Array.from(selectedLinkElement.parentElement.querySelectorAll('a')).indexOf(selectedLinkElement);
							finalTargetUrl = `${targetUrl}#${linkText}#${linkIndex}`;
						}
					} catch (e) {
						console.warn('[LSP] Error generating unique ID:', e);
					}

					// リンク設定を更新
					const updatedLinks = { ...(attributes._lspLinks || {}) };

					if (localIcon) {
						// アイコンが選択されている場合は設定を保存
						updatedLinks[finalTargetUrl] = { icon: localIcon };
					} else {
						// アイコンが選択されていない場合は設定を削除
						delete updatedLinks[finalTargetUrl];
					}


					setAttributes({
						_lspLinks: updatedLinks,
					});

					// ローカル状態も更新
					setCurrentLinkUrl(finalTargetUrl); // ユニークIDを確実に設定
					setCurrentLinkSettings({ icon: localIcon });
					setHasChanges(false);


				} catch (error) {
					console.error('[LSP] Error in applyChanges:', error);
					alert('エラーが発生しました: ' + error.message);
				}
			};

			const resetChanges = () => {
				setLocalIcon(currentLinkSettings.icon || '');
				setHasChanges(false);
			};

			const toggleExpanded = () => {
				setIsExpanded(!isExpanded);
			};

			return (
				<div className={`lsp-extra ${isPopover ? 'lsp-extra--popover' : 'lsp-extra--sidebar'} ${isExpanded ? 'lsp-extra--expanded' : ''}`}>
					{isPopover && (
						<div className="lsp-header" onClick={toggleExpanded}>
							<span className="lsp-header__title">
								アイコン設定
								{localIcon && (
									<span className="lsp-header__indicator">●</span>
								)}
								{displayUrl && (
									<span className="lsp-header__url" title={displayUrl}>
										{displayUrl.length > 30 ? displayUrl.substring(0, 30) + '...' : displayUrl}
									</span>
								)}
							</span>
							<span className={`lsp-header__toggle ${isExpanded ? 'lsp-header__toggle--expanded' : ''}`}>
								▼
							</span>
						</div>
					)}

					<div className={`lsp-content ${isPopover && !isExpanded ? 'lsp-content--collapsed' : ''}`}>
						<SelectControl
							label="アイコン選択"
							value={localIcon}
							options={[
								{ label: '— アイコンなし —', value: '' },
								{ label: 'アイコン01', value: 'icon-01' },
								{ label: 'アイコン02', value: 'icon-02' },
								{ label: 'アイコン03', value: 'icon-03' },
								{ label: 'アイコン04', value: 'icon-04' },
							]}
							onChange={handleIconChange}
						/>
						{hasChanges && (
							<div className="lsp-actions">
								<Button
									variant="primary"
									size="small"
									onClick={applyChanges}
								>
									適用
								</Button>
								<Button
									variant="secondary"
									size="small"
									onClick={resetChanges}
								>
									リセット
								</Button>
							</div>
						)}
					</div>
				</div>
			);
		};

		// サイドバーUI
		const SidebarUI = (
			<InspectorControls>
				<PanelBody title="Link Icon Settings" initialOpen={false}>
					<ExtraUI isPopover={false} />
				</PanelBody>
			</InspectorControls>
		);

		// ポップオーバーUI（ポータル）- 通常表示モードの時のみ表示
		const shouldShowPortalUI = mountNode && !linkEditMode;
		const PortalUI = shouldShowPortalUI ? createPortal(
			<ExtraUI isPopover={true} />,
			mountNode
		) : null;

		return (
			<Fragment>
				<BlockEdit {...props} />
				{SidebarUI}
				{PortalUI}
			</Fragment>
		);
	},
	'withLinkSettingsPlus'
);

addFilter('editor.BlockEdit', 'link-settings-plus/block-edit', withLinkSettingsPlus);

/* === Step 3: リンク個別設定の保存時属性注入 === */
addFilter(
	'blocks.getSaveElement',
	'link-settings-plus/save-props',
	(element, blockType, attributes) => {
		// getSaveElement フィルター処理

		if (!element || !attributes) {
			return element;
		}

		const { _lspLinks, content } = attributes;
		if (!_lspLinks || Object.keys(_lspLinks).length === 0) {
			return element;
		}

		// 段落ブロックの場合、content属性を直接処理
		if (blockType?.name === 'core/paragraph' && content) {
			// contentがオブジェクトの場合、originalHTMLプロパティを取得
			let contentString = '';
			if (typeof content === 'string') {
				contentString = content;
			} else if (content && typeof content === 'object' && content.originalHTML) {
				contentString = content.originalHTML;
			} else if (content && typeof content === 'object' && content.toString) {
				// フォールバック: toStringメソッドを試行
				contentString = content.toString();
			}

			if (!contentString || typeof contentString !== 'string') {
				return element;
			}

			let processedContent = contentString;

			// より安全な一括置換アプローチ
			const allLinksRegex = /<a[^>]*href=["']([^"']+)["'][^>]*>([^<]*)<\/a>/gi;
			let allLinks = [];
			let match;

			// 全リンクを抽出してインデックス付きリストを作成（位置情報も保存）
			while ((match = allLinksRegex.exec(processedContent)) !== null) {
				const [fullMatch, href, text] = match;
				allLinks.push({
					fullMatch,
					href,
					text: text.trim(),
					index: allLinks.length,
					startPos: match.index,
					endPos: match.index + fullMatch.length
				});
			}


			// 置換対象のリンクを特定し、後ろから前に向かって置換（位置がずれないように）
			const replacements = [];

			for (const [uniqueId, settings] of Object.entries(_lspLinks)) {
				if (!settings.icon) continue;

				// ユニークIDから元のURLとリンク情報を抽出
				const parts = uniqueId.split('#');
				const originalUrl = parts[0];
				const linkText = parts[1] || '';
				const linkIndex = parseInt(parts[2]) || 0;


				// 対応するリンクを検索
				const targetLink = allLinks.find(link => {
					// URLの一致をチェック（エンコード/デコードも考慮）
					const urlMatches = link.href === originalUrl ||
						link.href === encodeURI(originalUrl) ||
						link.href === decodeURI(originalUrl) ||
						decodeURIComponent(link.href) === decodeURIComponent(originalUrl);

					return urlMatches && link.text === linkText && link.index === linkIndex;
				});

				if (targetLink) {

					// 既にdata-icon属性がある場合は更新、ない場合は追加
					let updatedMatch;
					if (targetLink.fullMatch.includes('data-icon=')) {
						updatedMatch = targetLink.fullMatch.replace(/data-icon=["'][^"']*["']/, `data-icon="${settings.icon}"`);
					} else {
						updatedMatch = targetLink.fullMatch.replace('>', ` data-icon="${settings.icon}">`);
					}

					replacements.push({
						startPos: targetLink.startPos,
						endPos: targetLink.endPos,
						original: targetLink.fullMatch,
						replacement: updatedMatch,
						linkText: targetLink.text,
						icon: settings.icon
					});
				} else {
					console.warn('[LSP Save] Could not find target link for:', uniqueId);
				}
			}

			// 位置の後ろから前に向かって置換（文字列の位置がずれないように）
			replacements.sort((a, b) => b.startPos - a.startPos);

			for (const replacement of replacements) {
				const before = processedContent.substring(0, replacement.startPos);
				const after = processedContent.substring(replacement.endPos);
				processedContent = before + replacement.replacement + after;
			}

			// content属性が変更された場合、新しい属性でelementを返す
			if (processedContent !== contentString) {
				// RichTextコンポーネントを探して更新
				const updateRichTextContent = (node) => {
					if (!node || typeof node !== 'object') return node;

					// RichTextコンポーネントの場合
					if (node.props && typeof node.type === 'function') {
						return {
							...node,
							props: {
								...node.props,
								value: processedContent
							}
						};
					}

					// 子要素がある場合は再帰的に処理
					if (node.props?.children) {
						const children = node.props.children;
						const processedChildren = Array.isArray(children)
							? children.map(updateRichTextContent)
							: updateRichTextContent(children);

						return {
							...node,
							props: {
								...node.props,
								children: processedChildren,
							},
						};
					}

					return node;
				};

				return updateRichTextContent(element);
			}
		}

		// 再帰的にリンク要素を探して個別設定を適用（従来の処理）
		const injectLinkAttributes = (node) => {
			if (!node || typeof node !== 'object') {
				return node;
			}

			// <a>タグの場合
			if (node.type === 'a') {
				const href = node.props?.href;

				if (!href) {
					return node;
				}

				// このリンクの設定を取得
				let linkSettings = _lspLinks[href];

				// 完全一致しない場合、部分一致を試行
				if (!linkSettings) {
					for (const [savedUrl, settings] of Object.entries(_lspLinks)) {
						if (href.includes(savedUrl) || savedUrl.includes(href)) {
							linkSettings = settings;
							break;
						}
					}
				}

				if (!linkSettings || !linkSettings.icon) {
					return node;
				}

				const newProps = { ...node.props };

				// data-icon属性の追加
				if (linkSettings.icon) {
					newProps['data-icon'] = linkSettings.icon;
				}

				return { ...node, props: newProps };
			}

			// 子要素がある場合は再帰的に処理
			if (node.props?.children) {
				const children = node.props.children;
				const processedChildren = Array.isArray(children)
					? children.map(child => injectLinkAttributes(child))
					: injectLinkAttributes(children);

				return {
					...node,
					props: {
						...node.props,
						children: processedChildren,
					},
				};
			}

			return node;
		};

		return injectLinkAttributes(element);
	}
);

/* === Step 4: 改善されたバッチ処理 === */
window.lspBatchUpdate = (options = {}) => {
	const { icon: iconValue = '', confirm = true } = options;

	try {
		if (confirm && !window.confirm(`全てのブロックのリンクアイコンを更新しますか？\n\nIcon: ${iconValue || '(なし)'}`)) {
			return;
		}

		const { getBlocks } = wp.data.select('core/block-editor');
		const { updateBlockAttributes } = wp.data.dispatch('core/block-editor');

		const blocks = getBlocks();
		let updated = 0;

		const updateBlock = (block) => {
			if (block.attributes && '_lspLinks' in block.attributes) {
				const currentLinks = block.attributes._lspLinks || {};
				const updatedLinks = {};

				// 既存のリンクすべてに新しい設定を適用
				Object.keys(currentLinks).forEach(url => {
					if (iconValue) {
						updatedLinks[url] = { icon: iconValue };
					}
					// アイコンが空の場合は設定を削除（何もしない）
				});

				if (Object.keys(updatedLinks).length > 0) {
					updateBlockAttributes(block.clientId, {
						_lspLinks: updatedLinks,
					});
					updated++;
				}
			}

			// 子ブロックも処理
			if (block.innerBlocks?.length > 0) {
				block.innerBlocks.forEach(updateBlock);
			}
		};

		blocks.forEach(updateBlock);


		if (updated > 0) {
			// 成功通知
			const notification = wp.data.dispatch('core/notices')?.createSuccessNotice;
			if (notification) {
				notification(`${updated} 件のブロックを更新しました`, { type: 'snackbar', isDismissible: true });
			} else {
				alert(`${updated} 件のブロックを更新しました！`);
			}
		} else {
			alert('更新対象のブロックが見つかりませんでした。');
		}

		return { updated, total: blocks.length };
	} catch (error) {
		alert(`エラーが発生しました: ${error.message}`);
		return { error };
	}
};

// デバッグ用ヘルパー
window.lspDebug = {
	getBlocks: () => wp.data.select('core/block-editor').getBlocks(),
	findPopover: () => document.querySelector('.block-editor-link-control'),
	checkEditMode: () => {
		const linkControl = document.querySelector('.block-editor-link-control');
		const linkInput = document.querySelector('.block-editor-link-control__search-input input');
		const linkTools = document.querySelector('.block-editor-link-control__tools');
		const hasEditClass = linkControl?.querySelector('.block-editor-link-control__search-input');
		const selectedBoundaryLink = document.querySelector('a[data-rich-text-format-boundary="true"]');

		return {
			linkControl: !!linkControl,
			linkInput: !!linkInput,
			inputVisible: linkInput?.offsetParent !== null,
			linkTools: !!linkTools,
			hasEditClass: !!hasEditClass,
			isEditMode: linkInput?.offsetParent !== null && !linkTools && !!hasEditClass,
			shouldShowUI: !(linkInput?.offsetParent !== null && !linkTools && !!hasEditClass),
			currentUrl: linkInput?.value || '',
			selectedBoundaryLink: !!selectedBoundaryLink,
			selectedBoundaryUrl: selectedBoundaryLink?.href || ''
		};
	},
	getAllLinkSettings: () => {
		const blocks = wp.data.select('core/block-editor').getBlocks();
		const allSettings = {};

		const collectSettings = (block) => {
			if (block.attributes?._lspLinks) {
				Object.assign(allSettings, block.attributes._lspLinks);
			}
			if (block.innerBlocks?.length > 0) {
				block.innerBlocks.forEach(collectSettings);
			}
		};

		blocks.forEach(collectSettings);
		return allSettings;
	},
	enableVerbose: () => { window.lspDebug.verbose = true; },
	disableVerbose: () => { window.lspDebug.verbose = false; },
	version: '0.3.0-icon-only'
};

// Link Settings Plus プラグインが読み込まれました
