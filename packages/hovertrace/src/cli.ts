#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { doctor, formatReport } from './setup/doctor/index.ts'
import { planSetup, SetupError, type Plan } from './setup/init/project.ts'
import { runTry } from './try/run.ts'

const USAGE = `Usage: hovertrace init [--dry-run]
       hovertrace doctor [--url <dev server address>]
       hovertrace try -- <dev command>

  init     sets up Hovertrace in the Next.js app, Vite app or Node server in this folder
  doctor   checks the setup in this folder and says how to fix each problem
  try      runs your dev command with Hovertrace added, without changing any file

  --dry-run  show what init would change without changing anything
  --url      also check that the dev server at this address answers Hovertrace`

function install({ packageManager }: Plan, root: string) {
  const args = [packageManager === 'npm' ? 'install' : 'add', 'hovertrace']
  console.log(`Installing: ${packageManager} ${args.join(' ')}`)
  const { status } = spawnSync(packageManager, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (status !== 0) throw new SetupError('The install failed, so no files were changed.')
}

function list(title: string, lines: string[]) {
  if (lines.length > 0) console.log(`\n${title}\n${lines.map((line) => `  ${line}`).join('\n')}`)
}

function init(root: string, dryRun: boolean) {
  const plan = planSetup(root)
  if (!dryRun) {
    if (!plan.installed) install(plan, root)
    for (const { file, content } of plan.changes) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), content)
    }
  } else if (!plan.installed) {
    console.log(`Would install hovertrace with ${plan.packageManager}`)
  }

  list(dryRun ? 'Would create' : 'Created', plan.changes.filter(({ created }) => created).map(({ file }) => file))
  list(dryRun ? 'Would change' : 'Changed', plan.changes.filter(({ created }) => !created).map(({ file }) => file))
  list('Already set up', plan.alreadyDone)
  list('You need to do this by hand', plan.manual)
  list('Check', plan.notes)
  if (!dryRun && plan.manual.length === 0) {
    console.log('\nDone. Restart your dev server, open your app and hover over a value.')
    console.log('Keep the dev server private: traced database values can be read through it.')
  }
}

function doctorFlags(flags: string[]): { url?: string } | null {
  const [flag, value, ...rest] = flags
  if (flag === undefined) return {}
  if (rest.length > 0) return null
  if (flag === '--url' && value) return { url: value }
  if (flag.startsWith('--url=') && flag.length > 6 && value === undefined) return { url: flag.slice(6) }
  return null
}

async function main([command, ...flags]: string[]) {
  if (command === 'try') {
    try {
      process.exitCode = await runTry(flags, process.cwd())
    } catch (error) {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    }
    return
  }
  const options = command === 'doctor' ? doctorFlags(flags) : null
  const isInit = command === 'init' && flags.every((flag) => flag === '--dry-run')
  if (!isInit && !options) {
    console.log(USAGE)
    process.exitCode = command === undefined || command === '--help' || flags.includes('--help') ? 0 : 1
    return
  }
  const root = process.cwd()
  try {
    if (options) {
      const result = await doctor(root, options)
      console.log(formatReport(result, root))
      process.exitCode = result.problems > 0 ? 1 : 0
    } else {
      init(root, flags.includes('--dry-run'))
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}

await main(process.argv.slice(2))
