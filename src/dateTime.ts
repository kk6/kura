const pad = (n: number) => String(n).padStart(2, '0')

export const dateTime = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
