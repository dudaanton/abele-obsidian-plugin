export const currentLoopDrawing = String.raw`look: drawing
title: Magnetic field on the axis of a current loop
view: { azimuth: 54, elevation: 25 }
params: { a: 2.8, z: 3.6, k: 0.55 }
points:
  O: [0, 0, 0]
  P: [a, 0, 0]
  Q: [-a, 0, 0]
  M: [0, 0, z]
  Z: [0, 0, z + 2.6]
  BP: [k*z, 0, z + k*a]
  BQ: [-k*z, 0, z + k*a]
objects:
  - { type: plane, center: O, normal: [0, 0, 1], size: [6.8, 6.8] }
  - { type: circle, center: O, normal: [0, 0, 1], radius: a }
  - { type: wire, points: [O, P], label: '$a$', side: below }
  - { type: wire, points: [O, M], line: dashed, label: '$z$', side: left }
  - { type: wire, points: [M, Z], line: dotted }
  - { type: wire, points: [P, M], line: dotted, label: '$r$', side: right }
  - { type: wire, points: [Q, M], line: dotted }
  - { type: point, at: O, label: O, side: below }
  - { type: point, at: M, label: M, side: right }
  - { type: arrow, from: P, direction: [0, 1, 0], length: 1.15, label: '$I\,d\vec{\ell}_{P}$', side: above, offset: 4 }
  - { type: arrow, from: Q, direction: [0, -1, 0], length: 1.15, label: '$I\,d\vec{\ell}_{Q}$', side: below, offset: 4 }
  - { type: arrow, from: M, to: BP, projections: [[0, 0, 1]], label: '$d\vec{B}_{P}$', side: right }
  - { type: arrow, from: M, to: BQ, projections: [[0, 0, 1]], label: '$d\vec{B}_{Q}$', side: left }
  - { type: angle, points: [BP, M, Z], radius: 1.15, label: '$\theta$', side: right }
notes:
  - '$r=\sqrt{a^2+z^2}$'
  - '$d\vec B=\frac{\mu_0 I}{4\pi r^3}\,d\vec\ell\times\vec r$'
  - '$\cos\theta=a/r$'
  - '$dB_z=dB\cos\theta$'
  - '$B_z=\frac{\mu_0 I a^2}{2(a^2+z^2)^{3/2}}$'`

export const pointChargeDrawing = String.raw`look: drawing
title: Field components of a point charge
view: { azimuth: 24, elevation: -16 }
points: { Q: [0, 0, 0], A: [2, 0, 1], T: [4, 0, 2], H: [4, 0, 1] }
objects:
  - { type: point, at: Q, label: '$+q$', side: left }
  - { type: point, at: A, label: A, side: below }
  - { type: wire, points: [Q, A], line: dotted, label: r }
  - { type: arrow, from: A, to: T, projections: [[1, 0, 0], [0, 0, 1]], label: '$\vec E$' }
  - { type: right-angle, points: [A, H, T], radius: 0.2 }
notes:
  - '$\vec E = E_x\vec e_x + E_z\vec e_z$'`

export const magneticForceDrawing = String.raw`look: drawing
title: Force on a current in a magnetic field
view: { azimuth: 38, elevation: -34 }
points: { O: [0, 0, 0], I: [2.4, 0, 0], B: [0, 2.4, 0], F: [0, 0, 2.4] }
objects:
  - { type: point, at: O }
  - { type: arrow, from: O, to: I, label: '$I\vec\ell$', side: right }
  - { type: arrow, from: O, to: B, label: '$\vec B$', side: left }
  - { type: arrow, from: O, to: F, label: '$\vec F$' }
  - { type: right-angle, points: [I, O, B], radius: 0.34 }
  - { type: right-angle, points: [B, O, F], radius: 0.42 }
  - { type: right-angle, points: [I, O, F], radius: 0.51 }
notes:
  - '$\vec F = I\vec\ell \times \vec B$'`
