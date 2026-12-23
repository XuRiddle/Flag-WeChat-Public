import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

async function compiled(relativeFile) {
  const source = await readFile(new URL('../miniprogram/' + relativeFile, import.meta.url), 'utf8')
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
}

export async function loadLibrary(name, modules = {}, globals = {}) {
  const exports = {}
  runInNewContext(await compiled('lib/' + name + '.ts'), {
    exports, ...globals, require: path => modules[path.split('/').pop()],
  })
  return exports
}

export async function loadComponent(name, modules, globals = {}) {
  let component
  runInNewContext(await compiled('components/' + name + '/index.ts'), {
    exports: {}, ...globals, Component: definition => { component = definition },
    require: path => modules[path.split('/').pop()],
  })
  return component
}

export async function loadPage(name, modules, globals = {}) {
  let page
  runInNewContext(await compiled('pages/' + name + '/index.ts'), {
    exports: {}, ...globals, Page: definition => { page = definition },
    require: path => modules[path.split('/').pop()],
  })
  page.setData = (changes, done) => {
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split('.')
      const key = keys.pop()
      const target = keys.reduce((parent, name) => parent[name], page.data)
      target[key] = value
    }
    done?.()
  }
  return page
}
