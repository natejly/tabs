import type { PlanItem } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { buildTodoDag } from '../lib/todoDag'

const VAR: Record<string, string> = { completed: '--ok', in_progress: '--accent', failed: '--bad', blocked: '--bad', cancelled: '--text-3', ready: '--warn' }

/** Todo dependency graph: layered by depth, a few relaxation steps within each layer, orbit/zoom. */
export default function TodoGraph({ todos }: { todos: PlanItem[] }) {
  const host = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState('')
  const dag = useMemo(() => buildTodoDag(todos), [todos])
  useEffect(() => {
    const el = host.current
    if (!el) return
    const col = (v: string, d: string) => new THREE.Color(getComputedStyle(document.documentElement).getPropertyValue(v).trim() || d)
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(window.devicePixelRatio)
    el.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.set(0, 0, 9)
    const controls = new OrbitControls(camera, renderer.domElement)
    // layout: x by depth, y spread per layer, z nudged apart so orbiting reads as 3D
    const layers = new Map<number, number[]>()
    dag.nodes.forEach((n, i) => layers.set(n.depth, [...(layers.get(n.depth) ?? []), i]))
    const maxD = Math.max(0, ...layers.keys())
    const pos = dag.nodes.map((n) => new THREE.Vector3((n.depth - maxD / 2) * 2.2, 0, 0))
    layers.forEach((idx) => idx.forEach((i, k) => { pos[i].y = (k - (idx.length - 1) / 2) * 1.4; pos[i].z = (k % 2) * 0.6 }))
    const at = new Map(dag.nodes.map((n, i) => [n.id, i]))
    for (let step = 0; step < 20; step++) {
      for (const e of dag.edges) {
        const a = pos[at.get(e.from)!], b = pos[at.get(e.to)!]
        const dy = (b.y - a.y) * 0.05
        a.y += dy; b.y -= dy
      }
      layers.forEach((idx) => idx.forEach((i) => idx.forEach((j) => {
        if (i < j && Math.abs(pos[i].y - pos[j].y) < 0.9) { pos[i].y += 0.1; pos[j].y -= 0.1 }
      })))
    }
    const geo = new THREE.SphereGeometry(0.28, 20, 14)
    const mats = new Map<string, THREE.MeshBasicMaterial>()
    const meshes = dag.nodes.map((n, i) => {
      let m = mats.get(n.state)
      if (!m) mats.set(n.state, (m = new THREE.MeshBasicMaterial({ color: col(VAR[n.state] ?? '--text-2', '#888') })))
      const mesh = new THREE.Mesh(geo, m)
      mesh.position.copy(pos[i])
      mesh.userData.label = `${n.label} (${n.state.replace('_', ' ')})`
      scene.add(mesh)
      return mesh
    })
    const lineGeo = new THREE.BufferGeometry().setFromPoints(dag.edges.flatMap((e) => [pos[at.get(e.from)!], pos[at.get(e.to)!]]))
    const lineMat = new THREE.LineBasicMaterial({ color: col('--text-3', '#888') })
    scene.add(new THREE.LineSegments(lineGeo, lineMat))
    const draw = () => renderer.render(scene, camera)
    controls.addEventListener('change', draw)
    const recolor = () => {
      mats.forEach((m, state) => m.color.copy(col(VAR[state] ?? '--text-2', '#888')))
      lineMat.color.copy(col('--text-3', '#888'))
      draw()
    }
    const mo = new MutationObserver(recolor)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const resize = () => {
      const { width, height } = el.getBoundingClientRect()
      if (!width || !height) return
      renderer.setSize(width, height)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      draw()
    }
    const ro = new ResizeObserver(resize)
    ro.observe(el)
    resize()
    const ray = new THREE.Raycaster()
    const onMove = (ev: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera)
      setTip((ray.intersectObjects(meshes)[0]?.object.userData.label as string) ?? '')
    }
    renderer.domElement.addEventListener('pointermove', onMove)
    return () => {
      ro.disconnect()
      mo.disconnect()
      renderer.domElement.removeEventListener('pointermove', onMove)
      controls.dispose()
      geo.dispose(); lineGeo.dispose(); lineMat.dispose()
      mats.forEach((m) => m.dispose())
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [dag])
  return (
    <div className="todo-graph" ref={host} role="img" aria-label="Todo dependency graph">
      {tip && <div className="todo-graph-tip">{tip}</div>}
    </div>
  )
}
