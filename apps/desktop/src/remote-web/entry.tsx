import { createRoot } from 'react-dom/client'
import { parsePairFragment } from '@infra/shared'
import '@xterm/xterm/css/xterm.css'
import './style.css'
import { App } from './App'
import { lang } from './lib/i18n'

document.documentElement.lang = lang

// Bí mật ghép nằm trong fragment (#pair=…): đọc một lần rồi xoá khỏi thanh địa chỉ + lịch sử, để
// nạp lại trang, chia sẻ link hay mở lại từ lịch sử không mang nó theo.
const pairLink = parsePairFragment(window.location.hash)
if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search)

const root = document.getElementById('root')
if (root) createRoot(root).render(<App pairLink={pairLink} />)
