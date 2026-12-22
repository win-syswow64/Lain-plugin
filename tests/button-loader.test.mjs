import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL } from 'node:url'

// Run the loader against temporary extensions without starting watchers or fetching repositories.
test('legacy support file and button modules share priority, reload, and unload semantics', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lain-buttons-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const source = fs.readFileSync(new URL('../adapter/QQBot/plugins.js', import.meta.url), 'utf8')
  const code = source.slice(source.indexOf('class Button'), source.indexOf('const plugin = new Button'))
  const Button = new Function('fs', 'path', 'pathToFileURL', 'pluginRoot', 'logger', 'return ' + code)(
    fs, path, pathToFileURL, root, { debug () {}, mark () {}, error: assert.fail })
  class Offline extends Button { initialize () {} }
  const loader = new Offline()
  const modules = loader.botModules
  const write = (file, priority) => {
    const full = path.join(root, file)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, 'export default class { plugin = { priority: ' + priority +
      ', rule: [{ fnc: "run" }] }; run (e) { return e.reply(this.plugin.priority) } }')
    return full
  }
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}')
  const support = write('plugins/demo/lain.support.js', 50)
  const top = write('plugins/button/test.js', 20)
  const nested = write('plugins/button/example/sub/test.js', 10)
  await loader.handleFileChange(support, 'add')
  await loader.reloadButtonFile(top, 'add')
  await loader.reloadButtonFile(nested, 'add')
  const results = () => modules.map(m => m.run({ reply: x => x }))
  assert.deepEqual(results(), [10, 20, 50])
  write('plugins/button/test.js', 5)
  await Promise.all([loader.reloadButtonFile(top, 'change'), loader.reloadButtonFile(top, 'change')])
  assert.deepEqual(results(), [5, 10, 50])
  await loader.reloadButtonFile(nested, 'unlink')
  await loader.handleFileChange(support, 'unlink')
  assert.deepEqual(results(), [5])
})
