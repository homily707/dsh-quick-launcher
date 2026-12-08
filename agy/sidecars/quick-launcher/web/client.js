(function () {
  var root = document.getElementById('root')
  if (!root) return
  root.dataset.mounted = 'true'

  var CSS = [
    ':root{color-scheme:light dark}',
    '*{box-sizing:border-box}',
    'body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:12px;line-height:1.45;color:var(--foreground,CanvasText);background:var(--background,Canvas)}',
    '.ql-app{height:100vh;overflow-y:auto;padding:12px;display:grid;gap:16px;align-content:start}',
    '.ql-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}',
    '.ql-title{margin:0 0 2px;font-size:14px;font-weight:600}',
    '.ql-intro{margin:0;font-size:11px;color:var(--muted-foreground,gray)}',
    '.ql-head-actions{display:flex;align-items:center;gap:6px}',
    '.ql-section{display:grid;gap:8px}',
    '.ql-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
    '.ql-section-title{margin:0;font-size:13px;font-weight:600}',
    '.ql-hint{margin:0;font-size:11px;color:var(--muted-foreground,gray)}',
    '.ql-card{border:1px solid var(--border,color-mix(in srgb,CanvasText 16%,transparent));border-radius:8px;overflow:hidden}',
    '.ql-row{display:grid;gap:6px;padding:8px 10px;border-top:1px solid var(--border,color-mix(in srgb,CanvasText 12%,transparent))}',
    '.ql-row:first-child{border-top:0}',
    '.ql-row-top{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.ql-row-name{font-weight:500;overflow-wrap:anywhere}',
    '.ql-row-meta{font-size:10px;color:var(--muted-foreground,gray);overflow-wrap:anywhere}',
    '.ql-actions{display:flex;align-items:center;gap:4px;flex-wrap:wrap}',
    '.ql-btn{height:24px;padding:0 8px;border:1px solid var(--border,color-mix(in srgb,CanvasText 20%,transparent));border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:11px;cursor:pointer}',
    '.ql-btn:hover{background:color-mix(in srgb,currentColor 8%,transparent)}',
    '.ql-btn:disabled{opacity:.45;cursor:default}',
    '.ql-btn--primary{border-color:transparent;background:var(--primary,#557ee8);color:var(--primary-foreground,#fff)}',
    '.ql-btn--primary:hover{filter:brightness(1.06);background:var(--primary,#557ee8)}',
    '.ql-btn--active{border-color:var(--primary,#557ee8);background:color-mix(in srgb,var(--primary,#557ee8) 14%,transparent)}',
    '.ql-input,.ql-textarea{width:100%;border:1px solid var(--border,color-mix(in srgb,CanvasText 20%,transparent));border-radius:6px;background:var(--card,color-mix(in srgb,Canvas 96%,CanvasText));color:inherit;font:inherit;font-size:12px;outline:none}',
    '.ql-input{height:28px;padding:0 8px}',
    '.ql-textarea{min-height:84px;padding:7px 8px;resize:vertical;line-height:1.45}',
    '.ql-input:focus,.ql-textarea:focus{border-color:var(--primary,#557ee8)}',
    '.ql-check{display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer}',
    '.ql-status{min-height:16px;font-size:11px;color:var(--muted-foreground,gray)}',
    '.ql-status--ok{color:var(--primary,#557ee8)}',
    '.ql-status--error{color:#e56b6f}',
    '.ql-empty{padding:10px;font-size:11px;color:var(--muted-foreground,gray)}',
    '.ql-selected-grid{display:grid;grid-template-columns:1.2rem minmax(0,1fr) auto;gap:8px;align-items:center}',
    '.ql-order{font-size:10px;color:var(--muted-foreground,gray);text-align:right}',
    '.ql-inline-edit{display:grid;gap:6px;padding-top:4px}',
    '.ql-details{border:1px solid var(--border,color-mix(in srgb,CanvasText 16%,transparent));border-radius:8px;padding:8px 10px}',
    '.ql-details summary{cursor:pointer;font-weight:500}',
    '.ql-details[open] summary{margin-bottom:8px}',
  ].join('')

  var state = {
    loading: true,
    dirty: false,
    busy: false,
    status: null,
    config: { enabled: true, entryLabel: '', panelTitle: '', promptDir: '', prompts: [], skills: [] },
    promptRoot: '',
    promptFiles: [],
    skills: [],
    skillQuery: '',
    fileDrafts: {},
    confirmDelete: '',
    newFile: { name: '', text: '' },
    jsonText: '',
  }

  async function apiCall(url, body, method) {
    var fetcher = window.sidecar && typeof window.sidecar.fetch === 'function'
      ? window.sidecar.fetch.bind(window.sidecar)
      : window.fetch.bind(window)
    var opts = { method: method || 'POST' }
    if (body !== undefined && opts.method !== 'GET') {
      opts.headers = { 'Content-Type': 'application/json' }
      opts.body = JSON.stringify(body)
    }
    var res = await fetcher(url, opts)
    var text = await res.text()
    var parsed = {}
    if (text) {
      try { parsed = JSON.parse(text) } catch (_) { parsed = { error: text } }
    }
    if (!res.ok) {
      throw new Error(parsed.error || ('Request failed (' + res.status + ')'))
    }
    return parsed
  }

  async function getWorkspacePaths() {
    if (!window.sidecar || typeof window.sidecar.getWorkspaceUris !== 'function') return []
    try {
      var uris = await window.sidecar.getWorkspaceUris()
      return Array.isArray(uris) ? uris : []
    } catch (_) {
      return []
    }
  }

  function syncJsonText() {
    state.jsonText = JSON.stringify({
      promptDir: state.config.promptDir,
      prompts: state.config.prompts,
      skills: state.config.skills,
    }, null, 2)
  }

  async function loadAll() {
    state.loading = true
    render()
    try {
      var workspacePaths = await getWorkspacePaths()
      var data = await apiCall('/api/state', { workspacePaths: workspacePaths })
      state.config = data.config || state.config
      state.promptRoot = data.promptRoot || ''
      state.promptFiles = Array.isArray(data.promptFiles) ? data.promptFiles : []
      state.skills = Array.isArray(data.skills) ? data.skills : []
      state.dirty = false
      syncJsonText()
    } catch (err) {
      state.status = { kind: 'error', text: err.message }
    } finally {
      state.loading = false
      render()
    }
  }

  async function saveConfig() {
    if (state.busy) return
    state.busy = true
    state.status = { kind: 'info', text: '保存中…' }
    render()
    try {
      var workspacePaths = await getWorkspacePaths()
      var data = await apiCall('/api/config', {
        config: state.config,
        workspacePaths: workspacePaths,
      })
      state.config = data.config || state.config
      state.promptRoot = data.promptRoot || ''
      state.promptFiles = Array.isArray(data.promptFiles) ? data.promptFiles : []
      state.skills = Array.isArray(data.skills) ? data.skills : []
      state.dirty = false
      state.status = { kind: 'ok', text: '已保存（主页面 ⌘ 面板已同步更新）' }
      syncJsonText()
    } catch (err) {
      state.status = { kind: 'error', text: '保存失败：' + err.message }
    } finally {
      state.busy = false
      render()
    }
  }

  function moveItem(list, index, delta) {
    var target = index + delta
    if (target < 0 || target >= list.length) return list
    var next = list.slice()
    var item = next.splice(index, 1)[0]
    next.splice(target, 0, item)
    return next
  }

  var saveBtnNode = null

  function markDirtyInline() {
    state.dirty = true
    state.status = null
    syncJsonText()
    if (saveBtnNode) saveBtnNode.disabled = state.busy || !state.dirty
  }

  function touch() {
    state.dirty = true
    state.status = null
    syncJsonText()
    render()
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag)
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'className') node.className = attrs[k]
        else if (k === 'checked' || k === 'disabled' || k === 'value') node[k] = attrs[k]
        else if (k.startsWith('on') && typeof attrs[k] === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), attrs[k])
        } else if (attrs[k] !== undefined && attrs[k] !== null) {
          node.setAttribute(k, String(attrs[k]))
        }
      })
    }
    if (Array.isArray(children)) {
      children.forEach(function (child) {
        if (child === null || child === undefined || child === false) return
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
      })
    } else if (typeof children === 'string') {
      node.textContent = children
    }
    return node
  }

  function render() {
    root.innerHTML = ''
    var style = el('style', null, CSS)
    root.appendChild(style)

    var app = el('div', { className: 'ql-app' })
    root.appendChild(app)

    var saveBtn = el('button', {
      type: 'button',
      className: 'ql-btn ql-btn--primary',
      disabled: state.busy || !state.dirty,
      onClick: function () { void saveConfig() },
    }, state.busy ? '保存中…' : '保存')
    saveBtnNode = saveBtn

    var reloadBtn = el('button', {
      type: 'button',
      className: 'ql-btn',
      disabled: state.busy,
      onClick: function () { void loadAll() },
    }, '刷新')

    app.appendChild(el('div', { className: 'ql-head' }, [
      el('div', null, [
        el('h2', { className: 'ql-title' }, 'Quick Launcher'),
        el('p', { className: 'ql-intro' }, '管理输入框旁 ⌘ 快捷面板的 Prompt 片段与技能；保存后立即生效。'),
      ]),
      el('div', { className: 'ql-head-actions' }, [reloadBtn, saveBtn]),
    ]))

    if (state.status && state.status.text) {
      app.appendChild(el('div', {
        className: 'ql-status' + (state.status.kind === 'error' ? ' ql-status--error' : state.status.kind === 'ok' ? ' ql-status--ok' : ''),
      }, state.status.text))
    }

    if (state.loading) {
      app.appendChild(el('div', { className: 'ql-empty' }, '正在加载配置…'))
      return
    }

    // 1. General toggle
    var enabledCheck = el('input', {
      type: 'checkbox',
      checked: state.config.enabled !== false,
      onChange: function (e) {
        state.config.enabled = Boolean(e.target.checked)
        touch()
      },
    })
    app.appendChild(el('div', { className: 'ql-section' }, [
      el('label', { className: 'ql-check' }, [enabledCheck, '在输入框模型选择器旁显示 ⌘ 快捷按钮']),
    ]))

    // 2. Prompt Snippets
    var promptDirInput = el('input', {
      type: 'text',
      className: 'ql-input',
      value: state.config.promptDir,
      placeholder: '留空使用默认目录（支持 ~/ 路径）',
      onInput: function (e) {
        state.config.promptDir = e.target.value
        markDirtyInline()
      },
    })

    var selectedPromptMap = new Map(state.config.prompts.map(function (p) { return [p.name, p] }))
    var availablePromptSet = new Set(state.promptFiles)

    var selectedPromptList = el('div', { className: 'ql-card' })
    if (state.config.prompts.length === 0) {
      selectedPromptList.appendChild(el('div', { className: 'ql-empty' }, '还没有选择 Prompt 片段（从下方目录选择后才会出现在 ⌘ 面板）'))
    } else {
      state.config.prompts.forEach(function (item, idx) {
        var missing = !availablePromptSet.has(item.name)
        var labelInput = el('input', {
          type: 'text',
          className: 'ql-input',
          value: item.label || '',
          placeholder: item.name.replace(/\.md$/i, ''),
          onInput: function (e) {
            item.label = e.target.value
            markDirtyInline()
          },
        })
        var row = el('div', { className: 'ql-row' }, [
          el('div', { className: 'ql-selected-grid' }, [
            el('span', { className: 'ql-order' }, String(idx + 1)),
            el('div', null, [
              el('div', { className: 'ql-row-name' }, item.name + (missing ? '（文件不存在）' : '')),
              labelInput,
            ]),
            el('div', { className: 'ql-actions' }, [
              el('button', {
                type: 'button', className: 'ql-btn', disabled: idx === 0,
                onClick: function () { state.config.prompts = moveItem(state.config.prompts, idx, -1); touch() },
              }, '上移'),
              el('button', {
                type: 'button', className: 'ql-btn', disabled: idx === state.config.prompts.length - 1,
                onClick: function () { state.config.prompts = moveItem(state.config.prompts, idx, 1); touch() },
              }, '下移'),
              el('button', {
                type: 'button', className: 'ql-btn',
                onClick: function () {
                  state.config.prompts = state.config.prompts.filter(function (p) { return p.name !== item.name })
                  touch()
                },
              }, '移除'),
            ]),
          ]),
        ])
        selectedPromptList.appendChild(row)
      })
    }

    var fileListCard = el('div', { className: 'ql-card' })
    if (state.promptFiles.length === 0) {
      fileListCard.appendChild(el('div', { className: 'ql-empty' }, '目录里还没有 .md 文件'))
    } else {
      state.promptFiles.forEach(function (name) {
        var isSelected = selectedPromptMap.has(name)
        var draft = state.fileDrafts[name]
        var confirming = state.confirmDelete === name

        var rowChildren = [
          el('div', { className: 'ql-row-top' }, [
            el('span', { className: 'ql-row-name' }, name),
            el('div', { className: 'ql-actions' }, [
              el('button', {
                type: 'button',
                className: 'ql-btn' + (isSelected ? ' ql-btn--active' : ''),
                onClick: function () {
                  if (isSelected) {
                    state.config.prompts = state.config.prompts.filter(function (p) { return p.name !== name })
                  } else {
                    state.config.prompts = state.config.prompts.concat([{ name: name, label: '' }])
                  }
                  touch()
                },
              }, isSelected ? '已选' : '选择'),
              el('button', {
                type: 'button',
                className: 'ql-btn',
                onClick: async function () {
                  if (draft) {
                    delete state.fileDrafts[name]
                    render()
                    return
                  }
                  try {
                    var res = await apiCall('/api/prompts/read', { name: name })
                    state.fileDrafts[name] = res.text || ''
                    render()
                  } catch (err) {
                    state.status = { kind: 'error', text: '读取失败：' + err.message }
                    render()
                  }
                },
              }, draft !== undefined ? '收起' : '编辑'),
              confirming
                ? el('button', {
                    type: 'button', className: 'ql-btn ql-btn--primary',
                    onClick: async function () {
                      try {
                        var res = await apiCall('/api/prompts/remove', { name: name })
                        delete state.fileDrafts[name]
                        state.confirmDelete = ''
                        state.config = res.config || state.config
                        state.promptFiles = res.promptFiles || []
                        state.status = { kind: 'ok', text: '已删除 ' + name }
                        syncJsonText()
                        render()
                      } catch (err) {
                        state.status = { kind: 'error', text: '删除失败：' + err.message }
                        render()
                      }
                    },
                  }, '确认删除')
                : el('button', {
                    type: 'button', className: 'ql-btn',
                    onClick: function () { state.confirmDelete = name; render() },
                  }, '删除'),
              confirming
                ? el('button', {
                    type: 'button', className: 'ql-btn',
                    onClick: function () { state.confirmDelete = ''; render() },
                  }, '取消')
                : null,
            ]),
          ]),
        ]

        if (draft !== undefined) {
          var editorArea = el('textarea', {
            className: 'ql-textarea',
            value: draft,
            onInput: function (e) { state.fileDrafts[name] = e.target.value },
          })
          rowChildren.push(el('div', { className: 'ql-inline-edit' }, [
            editorArea,
            el('div', { className: 'ql-actions' }, [
              el('button', {
                type: 'button', className: 'ql-btn ql-btn--primary',
                onClick: async function () {
                  try {
                    await apiCall('/api/prompts/write', { name: name, text: state.fileDrafts[name] })
                    state.status = { kind: 'ok', text: '已保存 ' + name }
                    render()
                  } catch (err) {
                    state.status = { kind: 'error', text: '保存文件失败：' + err.message }
                    render()
                  }
                },
              }, '保存文件'),
            ]),
          ]))
        }
        fileListCard.appendChild(el('div', { className: 'ql-row' }, rowChildren))
      })
    }

    var newNameInput = el('input', {
      type: 'text',
      className: 'ql-input',
      value: state.newFile.name,
      placeholder: '新文件名（自动补 .md）',
      onInput: function (e) { state.newFile.name = e.target.value },
    })
    var newTextInput = el('textarea', {
      className: 'ql-textarea',
      value: state.newFile.text,
      placeholder: '输入 Prompt 文本内容…',
      onInput: function (e) { state.newFile.text = e.target.value },
    })
    var createCard = el('div', { className: 'ql-card' }, [
      el('div', { className: 'ql-row' }, [
        newNameInput,
        newTextInput,
        el('div', { className: 'ql-actions' }, [
          el('button', {
            type: 'button',
            className: 'ql-btn',
            onClick: async function () {
              var raw = state.newFile.name.trim()
              if (!raw || /[\\/\r\n]/.test(raw)) {
                state.status = { kind: 'error', text: '文件名无效' }
                render()
                return
              }
              var fileName = raw.endsWith('.md') ? raw : raw + '.md'
              try {
                var res = await apiCall('/api/prompts/write', { name: fileName, text: state.newFile.text })
                state.newFile = { name: '', text: '' }
                state.promptFiles = res.promptFiles || []
                state.status = { kind: 'ok', text: '已创建 ' + fileName }
                render()
              } catch (err) {
                state.status = { kind: 'error', text: '创建失败：' + err.message }
                render()
              }
            },
          }, '新建 Prompt 文件'),
        ]),
      ]),
    ])

    app.appendChild(el('div', { className: 'ql-section' }, [
      el('h3', { className: 'ql-section-title' }, 'Prompt 片段'),
      el('p', { className: 'ql-hint' }, '当前目录：' + (state.promptRoot || '-')),
      promptDirInput,
      selectedPromptList,
      fileListCard,
      createCard,
    ]))

    // 3. Skills
    var availableSkillMap = new Map(state.skills.map(function (s) { return [s.name, s] }))
    var selectedSkillSet = new Set(state.config.skills.map(function (s) { return s.name }))

    var selectedSkillList = el('div', { className: 'ql-card' })
    if (state.config.skills.length === 0) {
      selectedSkillList.appendChild(el('div', { className: 'ql-empty' }, '还没有选择技能'))
    } else {
      state.config.skills.forEach(function (item, idx) {
        var missing = !availableSkillMap.has(item.name)
        var labelInput = el('input', {
          type: 'text',
          className: 'ql-input',
          value: item.label || '',
          placeholder: '/' + item.name,
          onInput: function (e) {
            item.label = e.target.value
            markDirtyInline()
          },
        })
        selectedSkillList.appendChild(el('div', { className: 'ql-row' }, [
          el('div', { className: 'ql-selected-grid' }, [
            el('span', { className: 'ql-order' }, String(idx + 1)),
            el('div', null, [
              el('div', { className: 'ql-row-name' }, '/' + item.name + (missing ? '（未在当前目录发现）' : '')),
              labelInput,
            ]),
            el('div', { className: 'ql-actions' }, [
              el('button', {
                type: 'button', className: 'ql-btn', disabled: idx === 0,
                onClick: function () { state.config.skills = moveItem(state.config.skills, idx, -1); touch() },
              }, '上移'),
              el('button', {
                type: 'button', className: 'ql-btn', disabled: idx === state.config.skills.length - 1,
                onClick: function () { state.config.skills = moveItem(state.config.skills, idx, 1); touch() },
              }, '下移'),
              el('button', {
                type: 'button', className: 'ql-btn',
                onClick: function () {
                  state.config.skills = state.config.skills.filter(function (s) { return s.name !== item.name })
                  touch()
                },
              }, '移除'),
            ]),
          ]),
        ]))
      })
    }

    var searchInput = el('input', {
      type: 'text',
      className: 'ql-input',
      value: state.skillQuery,
      placeholder: '搜索技能名称或描述…',
      onInput: function (e) {
        state.skillQuery = e.target.value
        render()
      },
    })
    var q = state.skillQuery.trim().toLowerCase()
    var filteredSkills = state.skills.filter(function (s) {
      if (!q) return true
      return s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q)
    })

    var allSkillsCard = el('div', { className: 'ql-card' })
    if (filteredSkills.length === 0) {
      allSkillsCard.appendChild(el('div', { className: 'ql-empty' }, '没有匹配的技能'))
    } else {
      filteredSkills.forEach(function (skill) {
        var selected = selectedSkillSet.has(skill.name)
        allSkillsCard.appendChild(el('div', { className: 'ql-row' }, [
          el('div', { className: 'ql-row-top' }, [
            el('div', null, [
              el('div', { className: 'ql-row-name' }, '/' + skill.name),
              skill.description ? el('div', { className: 'ql-row-meta' }, skill.description) : null,
            ]),
            el('button', {
              type: 'button',
              className: 'ql-btn' + (selected ? ' ql-btn--active' : ''),
              onClick: function () {
                if (selected) {
                  state.config.skills = state.config.skills.filter(function (s) { return s.name !== skill.name })
                } else {
                  state.config.skills = state.config.skills.concat([{ name: skill.name, label: '' }])
                }
                touch()
              },
            }, selected ? '已选' : '选择'),
          ]),
        ]))
      })
    }

    app.appendChild(el('div', { className: 'ql-section' }, [
      el('h3', { className: 'ql-section-title' }, '技能'),
      el('p', { className: 'ql-hint' }, '点击技能会向输入框插入 /skill-name；顺序即面板显示顺序。'),
      selectedSkillList,
      searchInput,
      allSkillsCard,
    ]))

    // 4. Advanced JSON
    var jsonArea = el('textarea', {
      className: 'ql-textarea',
      value: state.jsonText,
      onInput: function (e) { state.jsonText = e.target.value },
    })
    app.appendChild(el('details', { className: 'ql-details' }, [
      el('summary', null, '高级 JSON（fallback）'),
      jsonArea,
      el('div', { className: 'ql-actions', style: 'margin-top:6px' }, [
        el('button', {
          type: 'button',
          className: 'ql-btn',
          onClick: function () {
            try {
              var parsed = JSON.parse(state.jsonText)
              if (typeof parsed.promptDir === 'string') state.config.promptDir = parsed.promptDir
              if (Array.isArray(parsed.prompts)) state.config.prompts = parsed.prompts
              if (Array.isArray(parsed.skills)) state.config.skills = parsed.skills
              touch()
            } catch (err) {
              state.status = { kind: 'error', text: 'JSON 格式错误：' + err.message }
              render()
            }
          },
        }, '应用到列表'),
      ]),
    ]))
  }

  void loadAll()
})()
