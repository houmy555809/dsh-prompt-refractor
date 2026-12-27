window.__ModuleLoader__.load({
  id: 'dsh-prompt-refractor',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'promptRefractor';
    const ROUTE = '/prompt-refractor/refine';
    const STOP_LABELS = new Set(['Stop generating', '停止生成']);

    const zh = {
      'eyebrow': '提示词细化',
      'title.loading': '正在细化你的提示词',
      'title.ready': '细化后的提示词',
      'title.error': '细化没有完成',
      'subtitle.loading': 'DeepSeek Flash 正在结合完整对话上下文扩写，稍等片刻…',
      'subtitle.ready': '已结合当前对话的 {count} 条消息生成，可自由修改后发送。',
      'subtitle.readyNoCount': '已结合完整对话上下文生成，可自由修改后发送。',
      'subtitle.error': '你的原文没有被改动，可以重试或直接发送原文。',
      'original.label': '原文',
      'original.show': '查看原文',
      'original.hide': '收起原文',
      'original.empty': '（空）',
      'editor.label': '编辑细化后的提示词',
      'editor.placeholder': '在这里编辑细化后的提示词…',
      'action.send': '发送',
      'action.refineAgain': '重新细化',
      'action.cancel': '取消',
      'action.sendOriginal': '直接发送原文',
      'action.retry': '重试',
      'hint.send': '发送',
      'hint.cancel': '取消',
      'error.empty': '细化结果为空，请重试或直接发送原文。',
      'error.slash': '细化结果以 “/” 开头会被当作命令，请先修改开头再发送。',
      'error.generic': '细化失败：{message}',
      'error.network': '无法连接到 DSH，请确认服务仍在运行。',
      'error.unknown': '未知错误',
      'error.http': '请求失败（HTTP {status}）',
      'error.sessionNotFound': '当前会话已失效或已关闭，请重新打开会话后再试。',
      'error.contextOverflow': '对话上下文超出了模型窗口，请先压缩会话或缩短草稿后重试。',
      'error.modelAuth': '细化模型未授权，请检查 DeepSeek API 凭据。',
      'error.modelQuota': 'DeepSeek 额度不足，请检查账户余额后重试。',
      'error.modelRateLimit': '请求过于频繁，请稍后重试。',
      'error.modelTruncated': '细化结果超出了输出上限，请重试或调大 maxOutputTokens。',
      'error.timeout': '细化超时，请重试。',
      'error.unavailable': '细化服务暂不可用，请确认 deepseek-flash 模型路由已配置。',
      'error.modelError': '细化模型调用失败，请稍后重试。',
      'error.history': '无法读取当前会话的对话历史，请重试。',
      'error.unauthorized': '登录状态已失效，请刷新页面后重试。',
      'loading.badge': '生成中',
    };
    const en = {
      'eyebrow': 'Prompt Refractor',
      'title.loading': 'Refining your prompt',
      'title.ready': 'Refined prompt',
      'title.error': 'Refining did not finish',
      'subtitle.loading': 'DeepSeek Flash is expanding it with the full conversation context…',
      'subtitle.ready': 'Generated from {count} messages in this conversation. Edit freely before sending.',
      'subtitle.readyNoCount': 'Generated from the full conversation context. Edit freely before sending.',
      'subtitle.error': 'Your original draft is untouched. Retry, or send the original directly.',
      'original.label': 'Original',
      'original.show': 'Show original',
      'original.hide': 'Hide original',
      'original.empty': '(empty)',
      'editor.label': 'Edit the refined prompt',
      'editor.placeholder': 'Edit the refined prompt here…',
      'action.send': 'Send',
      'action.refineAgain': 'Refine again',
      'action.cancel': 'Cancel',
      'action.sendOriginal': 'Send original',
      'action.retry': 'Retry',
      'hint.send': 'Send',
      'hint.cancel': 'Cancel',
      'error.empty': 'The refined prompt is empty. Retry, or send the original directly.',
      'error.slash': 'The refined prompt starts with “/”, which would run as a command. Edit its beginning before sending.',
      'error.generic': 'Refinement failed: {message}',
      'error.network': 'Could not reach DSH. Check that the server is still running.',
      'error.unknown': 'Unknown error',
      'error.http': 'Request failed (HTTP {status})',
      'error.sessionNotFound': 'This session is no longer active. Reopen it and try again.',
      'error.contextOverflow': 'The conversation exceeds the model context window. Compact the session or shorten the draft, then retry.',
      'error.modelAuth': 'The refinement model is not authorized. Check the DeepSeek API credential.',
      'error.modelQuota': 'DeepSeek quota is exhausted. Check the account balance and retry.',
      'error.modelRateLimit': 'Too many requests. Try again in a moment.',
      'error.modelTruncated': 'The refined prompt hit the output limit. Retry or raise maxOutputTokens.',
      'error.timeout': 'Refinement timed out. Try again.',
      'error.unavailable': 'Refinement is unavailable. Check that the deepseek-flash route is configured.',
      'error.modelError': 'The refinement model failed. Try again in a moment.',
      'error.history': 'Could not read this conversation\'s history. Try again.',
      'error.unauthorized': 'Your sign-in expired. Refresh the page and try again.',
      'loading.badge': 'Generating',
    };

    const CSS = `
.pr-frame{padding:6px calc(var(--dsh-composer-side-clearance) + 16px) 10px;display:flex;justify-content:center;background:linear-gradient(180deg,color-mix(in srgb,var(--dsw-alias-bg-base) 0%,transparent) 0px,var(--dsw-alias-bg-base) 36px)}
.pr-card{box-sizing:border-box;width:100%;max-width:var(--dsh-chat-content-width);--dsw-elevation-stroke-color:var(--dsw-alias-border-l2-darkmode-thin);border-radius:var(--dsw-radius-xl);background:var(--dsw-specific-input-major);box-shadow:var(--dsw-elevation-panel);color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;overflow:hidden;outline:none}
.pr-card,.pr-card *{box-sizing:border-box}
.pr-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:18px 16px 0 24px}
.pr-heading{min-width:0}
.pr-eyebrow{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;margin-bottom:5px;letter-spacing:.02em}
.pr-eyebrow svg{flex:none}
.pr-title{margin:0;font-size:16px;font-weight:500;line-height:22px;color:var(--dsw-alias-label-primary)}
.pr-subtitle{margin:5px 0 0;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.pr-headerSide{flex:none;display:flex;align-items:center;gap:6px}
.pr-badge{display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px;white-space:nowrap}
.pr-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);animation:pr-pulse 1s ease-in-out infinite}
@keyframes pr-pulse{0%,100%{opacity:.35}50%{opacity:1}}
.pr-close{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-tertiary);width:26px;height:26px;border-radius:999px;display:grid;place-items:center;cursor:pointer;padding:0}
.pr-close:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.pr-close:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}
.pr-body{padding:14px 24px 0;display:flex;flex-direction:column;gap:10px;min-height:0}
.pr-original{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);padding:10px 12px;display:flex;flex-direction:column;gap:6px}
.pr-originalHead{display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.pr-originalText{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:21px;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;max-height:120px;overflow-y:auto}
.pr-originalText[data-collapsed]{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pr-link{appearance:none;border:none;background:transparent;color:var(--dsw-alias-state-business-primary);font-size:12px;line-height:18px;cursor:pointer;padding:2px 4px;border-radius:var(--dsw-radius-sm)}
.pr-link:hover{background:var(--dsw-alias-interactive-bg-hover)}
.pr-editor{display:flex;flex-direction:column;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform);transition:border-color .12s}
.pr-editor:focus-within{border-color:var(--dsw-alias-state-business-primary)}
.pr-textarea{appearance:none;border:none;outline:none;resize:none;width:100%;min-height:112px;max-height:min(240px,34vh);overflow-y:auto;background:transparent;color:var(--dsw-alias-label-primary);caret-color:var(--dsw-alias-state-business-primary);font-family:var(--dsw-font-family);font-size:14px;line-height:24px;padding:12px 14px;display:block;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere}
.pr-textarea::placeholder{color:var(--dsw-alias-label-caption)}
.pr-textarea:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.pr-loading{display:flex;align-items:center;gap:12px;min-height:112px;padding:12px 14px}
.pr-spinner{flex:none;width:18px;height:18px;border-radius:50%;border:2px solid var(--dsw-alias-border-l3);border-top-color:var(--dsw-alias-state-business-primary);animation:pr-spin .8s linear infinite}
@keyframes pr-spin{to{transform:rotate(360deg)}}
.pr-loadingCopy{min-width:0;display:flex;flex-direction:column;gap:3px}
.pr-loadingTitle{font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
.pr-loadingSub{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.pr-skeleton{display:flex;flex-direction:column;gap:7px;margin-top:4px}
.pr-skeleton span{display:block;height:8px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);animation:pr-pulse 1.2s ease-in-out infinite}
.pr-skeleton span:nth-child(1){width:82%}
.pr-skeleton span:nth-child(2){width:64%;animation-delay:.15s}
.pr-skeleton span:nth-child(3){width:44%;animation-delay:.3s}
.pr-error{display:flex;align-items:flex-start;gap:8px;border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 28%,transparent);border-radius:var(--dsw-radius-lg);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,transparent);padding:10px 12px;color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:20px;word-break:break-word}
.pr-error svg{flex:none;margin-top:2px}
.pr-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px 12px 24px;flex-wrap:wrap}
.pr-footerMeta{display:flex;align-items:center;gap:6px 10px;min-width:0;flex-wrap:wrap;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.pr-kbd{border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-xs);padding:0 4px;font-family:var(--dsw-font-family-code,ui-monospace,monospace);font-size:10px;line-height:16px;color:var(--dsw-alias-label-secondary)}
.pr-actions{display:flex;align-items:center;gap:8px;margin-left:auto;flex-wrap:wrap}
.pr-btn{appearance:none;border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:13px;line-height:20px;height:32px;padding:0 12px;border-radius:999px;cursor:pointer;white-space:nowrap;transition:background-color .12s,color .12s,border-color .12s}
.pr-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.pr-btn:disabled{opacity:.45;cursor:default}
.pr-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.pr-btnSecondary{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.pr-btnSecondary:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l4)}
.pr-btnPrimary{background:var(--dsw-alias-button-info-fill);color:var(--dsw-alias-label-primary-foreground);padding:0 16px;font-weight:500}
.pr-btnPrimary:hover:not(:disabled){background:var(--dsw-alias-button-info-hover);color:var(--dsw-alias-label-primary-foreground)}
.pr-btnPrimary:disabled{opacity:.4}
.pr-spinnerSmall{width:12px;height:12px;border-width:1.5px;margin-right:6px;display:inline-block;vertical-align:-2px}
@media (max-width:720px){.pr-header{padding:14px 12px 0 18px}.pr-body{padding:12px 14px 0}.pr-footer{padding:12px 12px 10px 14px}.pr-card{border-radius:var(--dsw-radius-xl)}.pr-actions{width:100%}.pr-btnPrimary{margin-left:auto}}
@media (prefers-reduced-motion:reduce){.pr-dot,.pr-spinner,.pr-skeleton span{animation:none}}
`;

    function makeRequest(sessionId, key, original, locale) {
      const listeners = new Set();
      let snapshot = {
        kind: 'prompt-refinement', iteration: 0,
        key, sessionId, locale,
        original, originalLength: original.length,
        phase: 'loading', refined: '', error: '', contextCount: undefined,
        modelLabel: locale === 'zh' ? 'DeepSeek Flash' : 'DeepSeek Flash',
      };
      let abort;
      return {
        kind: 'prompt-refinement',
        key,
        sessionId,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        getSnapshot() { return snapshot; },
        set(patch) {
          snapshot = { ...snapshot, ...patch };
          for (const listener of [...listeners]) {
            try { listener(); } catch {}
          }
        },
        start() {
          abort?.abort();
          abort = new AbortController();
          this.set({ phase: 'loading', error: '', refined: '', original, originalLength: original.length });
          const current = abort;
          refine(current.signal, sessionId, original, locale).then((result) => {
            if (current.signal.aborted) return;
            const refined = (result.refined || '').trim();
            if (!refined) {
              this.set({ phase: 'error', error: 'empty', errorCode: 'empty' });
              return;
            }
            this.set({ phase: 'ready', refined, error: '', errorCode: '', contextCount: result.contextCount, modelLabel: result.modelLabel });
          }, (error) => {
            if (current.signal.aborted) return;
            this.set({ phase: 'error', error: error.userMessage || error.message || 'unknown', errorCode: error.code || 'unknown' });
          });
        },
        cancel() {
          abort?.abort();
          abort = undefined;
        },
        dispose() {
          abort?.abort();
          abort = undefined;
          listeners.clear();
        },
      };
    }

    async function refine(signal, sessionId, draft, locale) {
      let response;
      try {
        response = await fetch(ROUTE, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, draft, locale }),
          signal,
        });
      } catch (error) {
        if (signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
        throw Object.assign(new Error('network'), { code: 'network' });
      }
      let payload = undefined;
      try { payload = await response.json(); } catch {}
      if (!response.ok || !payload || payload.ok !== true) {
        const message = payload && typeof payload.error === 'string' && payload.error
          ? payload.error
          : `HTTP ${response.status}`;
        const code = payload && typeof payload.code === 'string' ? payload.code : `http-${response.status}`;
        throw Object.assign(new Error(message), { code, userMessage: message });
      }
      return payload;
    }

    let keySeq = 0;

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'prompt-refractor: dictionaries');
      ctx.effect(() => {
        if (typeof document === 'undefined') return () => {};
        const tag = document.createElement('style');
        tag.dataset.plugin = 'dsh-prompt-refractor';
        tag.dataset.pluginCss = 'dsh-prompt-refractor/style';
        tag.textContent = CSS;
        document.head.appendChild(tag);
        return () => { tag.remove(); };
      }, 'prompt-refractor: styles');

      const active = new Map();
      const publish = ctx.uiSession.registerPendingInteraction((pending) => pending.kind === 'prompt-refinement' ? 5 : 0);

      function withdraw(request, options = {}) {
        if (active.get(request.sessionId)?.key !== request.key) return;
        request.cancel();
        active.delete(request.sessionId);
        try { request.dispose(); } catch {}
        try { request.unpublish?.(); } catch {}
      }

      function open(request) {
        const previous = active.get(request.sessionId);
        if (previous) withdraw(previous);
        active.set(request.sessionId, request);
        request.unpublish = publish(request, async () => { withdraw(request); });
        request.start();
      }

      function Guard(props) {
        const { sessionId, useInput, inputActions, t } = props;
        const input = useInput((s) => s);
        const live = React.useRef({ input, actions: inputActions, sessionId, t });
        live.current = { input, actions: inputActions, sessionId, t };

        React.useEffect(() => {
          if (typeof document === 'undefined') return undefined;

          function readCard(target) {
            if (!(target instanceof Element)) return undefined;
            const card = target.closest('[data-composer-card]');
            if (card === null) return undefined;
            if (card.querySelector('[data-prompt-refractor-guard]') === null) return undefined;
            return card;
          }

          function shouldRefine() {
            const current = live.current;
            const state = current.input;
            if (current.sessionId === undefined || state === undefined) return false;
            if (state.phase !== 'plain') return false;
            const draft = state.draft ?? '';
            if (draft.trim() === '') return false;
            if (draft.trimStart().startsWith('/')) return false;
            if (active.has(current.sessionId)) return false;
            return true;
          }

          function startRefinement() {
            const current = live.current;
            const draft = current.input?.draft ?? '';
            if (!shouldRefine()) return;
            const key = `prompt-refinement:${String(current.sessionId)}:${++keySeq}`;
            const request = makeRequest(current.sessionId, key, draft, current.t ? detectLocale(current.t) : 'en');
            open(request);
          }

          function onKeyDown(event) {
            if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
            if (event.key !== 'Enter') return;
            if (event.shiftKey || event.altKey || event.getModifierState?.('AltGraph')) return;
            if (event.repeat) return;
            const target = event.target;
            if (!(target instanceof Element) || target.closest('[data-composer-input]') === null) return;
            if (readCard(target) === undefined) return;
            if (!shouldRefine()) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            startRefinement();
          }

          function onPointerDown(event) {
            if (event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
            const target = event.target;
            if (!(target instanceof Element)) return;
            const button = target.closest('button');
            if (button === null || button.disabled) return;
            if (readCard(button) === undefined) return;
            const label = button.getAttribute('aria-label') ?? '';
            if (STOP_LABELS.has(label)) return;
            const classes = String(button.className || '');
            const isPrimary = /(^|[\\s_])primary($|[\\s_])/.test(classes) || classes.includes('_primary') || /send/i.test(label) || /发送|排队|插话/.test(label);
            if (!isPrimary) return;
            if (!shouldRefine()) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            startRefinement();
          }

          document.addEventListener('keydown', onKeyDown, true);
          document.addEventListener('pointerdown', onPointerDown, true);
          return () => {
            document.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('pointerdown', onPointerDown, true);
          };
        }, []);

        return h('span', { 'data-prompt-refractor-guard': '', hidden: true });
      }

      function RefineComposer(props) {
        const request = props.matched;
        const { t, useInput, inputActions } = props;
        const snapshot = React.useSyncExternalStore(request.subscribe, request.getSnapshot, request.getSnapshot);
        const [draft, setDraft] = React.useState(snapshot.refined || '');
        const [showOriginal, setShowOriginal] = React.useState(false);
        const [formError, setFormError] = React.useState('');
        const [sending, setSending] = React.useState(false);
        const textareaRef = React.useRef(null);
        const cardRef = React.useRef(null);
        const lastPrefill = React.useRef(snapshot.refined || '');

        React.useEffect(() => {
          if (snapshot.refined && snapshot.refined !== lastPrefill.current) {
            lastPrefill.current = snapshot.refined;
            setDraft(snapshot.refined);
          }
        }, [snapshot.refined]);

        React.useEffect(() => {
          if (snapshot.phase === 'ready') {
            const node = textareaRef.current;
            if (node !== null) {
              node.focus();
              const end = node.value.length;
              try { node.setSelectionRange(end, end); } catch {}
            }
          } else if (snapshot.phase === 'loading') {
            cardRef.current?.focus?.({ preventScroll: true });
          }
        }, [snapshot.phase]);

        React.useEffect(() => () => { request.cancel(); }, [request]);

        React.useEffect(() => {
          function onEscape(event) {
            if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            close();
          }
          document.addEventListener('keydown', onEscape, true);
          return () => document.removeEventListener('keydown', onEscape, true);
        }, [request]);

        function close() {
          withdraw(request);
        }

        function sendValue(value, originalOnly = false) {
          if (sending) return;
          const text = originalOnly ? snapshot.original : value;
          if (originalOnly) {
            setSending(true);
            close();
            const actions = inputActions;
            setTimeout(() => { try { actions.submit(); } catch {} }, 0);
            return;
          }
          if (text.trim() === '') {
            setFormError(t('error.empty'));
            return;
          }
          if (text.trimStart().startsWith('/')) {
            setFormError(t('error.slash'));
            return;
          }
          setSending(true);
          setFormError('');
          const actions = inputActions;
          actions.setDraft(text);
          close();
          setTimeout(() => {
            try { actions.submit(); } catch {}
          }, 0);
        }

        function onTextareaKeyDown(event) {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.stopPropagation();
            sendValue(draft);
          }
        }

        const busy = snapshot.phase === 'loading';
        const ready = snapshot.phase === 'ready';
        const failed = snapshot.phase === 'error';
        const count = snapshot.contextCount;
        const subtitle = busy
          ? t('subtitle.loading')
          : ready
            ? (typeof count === 'number' && count > 0 ? t('subtitle.ready', { count }) : t('subtitle.readyNoCount'))
            : t('subtitle.error');
        const title = busy ? t('title.loading') : ready ? t('title.ready') : t('title.error');

        const sparkle = h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
          h('path', { d: 'M7.2 1.8l1.25 3.35L11.8 6.4 8.45 7.65 7.2 11 5.95 7.65 2.6 6.4l3.35-1.25L7.2 1.8Z', fill: 'currentColor' }),
          h('circle', { cx: 12.6, cy: 11.6, r: 1.2, fill: 'currentColor', opacity: 0.65 }),
        );
        const closeIcon = h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
          h('path', { d: 'M3.5 3.5l9 9m0-9l-9 9', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        );
        const warnIcon = h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
          h('circle', { cx: 8, cy: 8, r: 6.2, stroke: 'currentColor', strokeWidth: 1.3 }),
          h('path', { d: 'M8 4.8v3.7', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
          h('circle', { cx: 8, cy: 11, r: 0.8, fill: 'currentColor' }),
        );

        const originalBlock = h('div', { className: 'pr-original' },
          h('div', { className: 'pr-originalHead' },
            h('span', null, t('original.label')),
            h('button', { type: 'button', className: 'pr-link', onClick: () => setShowOriginal((v) => !v) }, showOriginal ? t('original.hide') : t('original.show')),
          ),
          h('div', { className: 'pr-originalText', 'data-collapsed': showOriginal ? undefined : '' }, snapshot.original || t('original.empty')),
        );

        let body;
        if (busy) {
          body = h('div', { className: 'pr-loading', role: 'status', 'aria-live': 'polite' },
            h('span', { className: 'pr-spinner', 'aria-hidden': true }),
            h('div', { className: 'pr-loadingCopy' },
              h('div', { className: 'pr-loadingTitle' }, t('subtitle.loading')),
              h('div', { className: 'pr-skeleton', 'aria-hidden': true }, h('span'), h('span'), h('span')),
            ),
          );
        } else if (failed) {
          body = h('div', { role: 'alert' },
            h('div', { className: 'pr-error' }, warnIcon, h('span', null, describeError(snapshot, t))),
          );
        } else {
          body = h('div', { className: 'pr-editor' },
            h('textarea', {
              ref: textareaRef,
              className: 'pr-textarea',
              value: draft,
              disabled: sending,
              spellCheck: false,
              'aria-label': t('editor.label'),
              placeholder: t('editor.placeholder'),
              onChange: (event) => { setDraft(event.target.value); setFormError(''); },
              onKeyDown: onTextareaKeyDown,
            }),
          );
        }

        const errorNote = formError
          ? h('div', { className: 'pr-error', role: 'alert', style: { marginTop: 8 } }, warnIcon, h('span', null, formError))
          : null;

        return h('div', { className: 'pr-frame', 'data-prompt-refractor': '' },
          h('section', { ref: cardRef, tabIndex: -1, className: 'pr-card', 'aria-label': t('title.ready'), 'aria-busy': busy ? 'true' : undefined, 'data-prompt-refractor-card': '' },
            h('header', { className: 'pr-header' },
              h('div', { className: 'pr-heading' },
                h('div', { className: 'pr-eyebrow' }, sparkle, h('span', null, t('eyebrow'))),
                h('h2', { className: 'pr-title' }, title),
                h('p', { className: 'pr-subtitle' }, subtitle),
              ),
              h('div', { className: 'pr-headerSide' },
                busy && h('span', { className: 'pr-badge' }, h('span', { className: 'pr-dot' }), t('loading.badge')),
                h('button', { type: 'button', className: 'pr-close', 'aria-label': t('action.cancel'), title: t('action.cancel'), onClick: close, disabled: sending }, closeIcon),
              ),
            ),
            h('div', { className: 'pr-body' },
              originalBlock,
              body,
              errorNote,
            ),
            h('footer', { className: 'pr-footer' },
              h('div', { className: 'pr-footerMeta' },
                !busy && !failed ? h(React.Fragment, null,
                  h('span', null, h('span', { className: 'pr-kbd' }, '⌘/Ctrl'), ' + ', h('span', { className: 'pr-kbd' }, 'Enter')),
                  h('span', null, t('hint.send')),
                  h('span', null, h('span', { className: 'pr-kbd' }, 'Esc'), ' ', t('hint.cancel')),
                ) : (snapshot.modelLabel ? h('span', null, snapshot.modelLabel) : null),
              ),
              h('div', { className: 'pr-actions' },
                !busy && h('button', {
                  type: 'button',
                  className: 'pr-btn',
                  onClick: () => { setFormError(''); request.start(); },
                  disabled: sending,
                }, failed ? t('action.retry') : t('action.refineAgain')),
                !busy && h('button', {
                  type: 'button',
                  className: 'pr-btn pr-btnSecondary',
                  onClick: () => sendValue('', true),
                  disabled: sending,
                }, t('action.sendOriginal')),
                h('button', {
                  type: 'button',
                  className: 'pr-btn',
                  onClick: close,
                  disabled: sending,
                }, t('action.cancel')),
                ready && h('button', {
                  type: 'button',
                  className: 'pr-btn pr-btnPrimary',
                  onClick: () => sendValue(draft),
                  disabled: sending || draft.trim() === '',
                }, t('action.send')),
              ),
            ),
          ),
        );
      }

      ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
        name: 'conversation.input.right',
        id: 'prompt-refractor-guard',
        order: 100,
        locale: NS,
      }, Guard));

      ctx.slots.inject('conversation.composer', () => ctx.slots.register({
        name: 'conversation.composer',
        select: ({ pendingInteraction }) => pendingInteraction && pendingInteraction.kind === 'prompt-refinement' ? pendingInteraction : null,
        locale: NS,
      }, RefineComposer));

      ctx.effect(() => () => {
        for (const request of [...active.values()]) withdraw(request);
        active.clear();
      }, 'prompt-refractor: pending requests');
    }

    const CODE_MESSAGES = {
      'empty': 'error.empty',
      'empty-output': 'error.empty',
      'network': 'error.network',
      'session-not-found': 'error.sessionNotFound',
      'context-overflow': 'error.contextOverflow',
      'model-auth': 'error.modelAuth',
      'model-quota': 'error.modelQuota',
      'model-rate-limit': 'error.modelRateLimit',
      'model-truncated': 'error.modelTruncated',
      'timeout': 'error.timeout',
      'model-unavailable': 'error.unavailable',
      'service-unavailable': 'error.unavailable',
      'model-error': 'error.modelError',
      'history-unavailable': 'error.history',
      'unauthorized': 'error.unauthorized',
      'forbidden': 'error.unauthorized',
    };

    function describeError(snapshot, t) {
      const key = CODE_MESSAGES[snapshot.errorCode];
      if (key !== undefined) return t(key);
      if (snapshot.errorCode && snapshot.errorCode.startsWith('http-')) {
        return t('error.http', { status: snapshot.errorCode.slice(5) }) + (snapshot.error ? ` — ${snapshot.error}` : '');
      }
      return snapshot.error ? t('error.generic', { message: snapshot.error }) : t('error.unknown');
    }

    function detectLocale(t) {
      try {
        if (typeof t === 'function') {
          const probe = t('action.send');
          if (probe === '发送') return 'zh';
        }
      } catch {}
      return 'en';
    }

    return {
      inject: ['slots', 'uiSession', 'locale'],
      apply,
    };
  },
});
