// The app's environment variables: LARP_<NAME>.
export function appEnv(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[`LARP_${name}`]
}
