// Shared admin student helpers (R-#315).
//
// A student of a course is an account with a premium purchase of the course
// (`premium_course_usuario`) or with progress in one of its guides
// (`guide_usuario` for a `cor1440_gen_actividadpf` of the course).

import { sql, type SqlBool } from 'kysely'

/**
 * Kysely SQL condition: the outer `usuario` (aliased `u`) is a student of the
 * course. Used by GET /api/admin/users?courseId=… and kept in one place so the
 * course count and the roster cannot diverge.
 */
export function courseStudentExistsSql(courseId: number) {
  return sql<SqlBool>`(
    EXISTS (
      SELECT 1
        FROM premium_course_usuario pcu
       WHERE pcu.course_id = ${courseId}
         AND pcu.usuario_id = u.id
    )
    OR EXISTS (
      SELECT 1
        FROM guide_usuario gu
        INNER JOIN cor1440_gen_actividadpf a ON a.id = gu.actividadpf_id
       WHERE a.proyectofinanciero_id = ${courseId}
         AND a."sufijoRuta" <> ''
         AND gu.usuario_id = u.id
    )
  )`
}

/**
 * Number of distinct students of a course, for the outer
 * `cor1440_gen_proyectofinanciero` row aliased `c`.
 */
export function courseStudentCountSql() {
  return sql<number>`(
    SELECT COUNT(*)::int
      FROM (
        SELECT pcu.usuario_id
          FROM premium_course_usuario pcu
         WHERE pcu.course_id = c.id
        UNION
        SELECT gu.usuario_id
          FROM guide_usuario gu
          INNER JOIN cor1440_gen_actividadpf a ON a.id = gu.actividadpf_id
         WHERE a.proyectofinanciero_id = c.id
           AND a."sufijoRuta" <> ''
      ) s
  )`
}
