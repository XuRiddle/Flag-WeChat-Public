import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

export async function loadPage(name, modules, globals = {}) {
  const source = await readFile(new URL('../miniprogram/pages/' + name + '/index.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  })
  let page
  runInNewContext(outputText, {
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
