/* c/spice_util.h
 *
 * What the CSPICE tools here share: stopping on a SPICE error, resolving
 * the output path before the tool changes directory, loading the
 * meta-kernel, and the Chebyshev series helpers. Each function is static
 * inline, so a tool compiles in only what it calls.
 *
 * ORRERY_PYTHON_DIR is python/, where the meta-kernel's PATH_VALUES start
 * (CMakeLists.txt defines it for every tool).
 */
#ifndef ORRERY_SPICE_UTIL_H
#define ORRERY_SPICE_UTIL_H

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include "SpiceUsr.h"

#ifndef ORRERY_PYTHON_DIR
#error "ORRERY_PYTHON_DIR must be defined (CMake sets it)"
#endif

/* Stops the tool (exit 1) if a SPICE call has failed since the last check,
 * with SPICE's long message. Under erract RETURN a failed call leaves later
 * ones returning at once, with stale or zero data, so a tool checks before
 * it trusts or writes what it got. */
static inline void die_if_failed(const char *what) {
  if (failed_c()) {
    SpiceChar msg[1841];
    getmsg_c("LONG", sizeof msg, msg);
    fprintf(stderr, "SPICE error in %s: %s\n", what, msg);
    exit(1);
  }
}

/* arg as an absolute path in out (n bytes), relative to the working
 * directory as it is now: the tools change to python/ before they write.
 * Stops the tool if the path does not fit. */
static inline void abs_path(const char *arg, char *out, size_t n) {
  int len;
  if (arg[0] == '/') len = snprintf(out, n, "%s", arg);
  else {
    char cwd[2048];
    if (!getcwd(cwd, sizeof cwd)) { perror("getcwd"); exit(1); }
    len = snprintf(out, n, "%s/%s", cwd, arg);
  }
  if (len < 0 || (size_t)len >= n) { fprintf(stderr, "output path too long: %s\n", arg); exit(1); }
}

/* SPICE errors returned rather than printed (die_if_failed reports them),
 * then python/data/metakernel.tm loaded from python/, whose paths it names
 * relative to. Leaves the working directory at python/. */
static inline void spice_init_metakernel(void) {
  erract_c("SET", 0, "RETURN");
  errprt_c("SET", 0, "NONE");
  if (chdir(ORRERY_PYTHON_DIR) != 0) { perror(ORRERY_PYTHON_DIR); exit(1); }
  furnsh_c("data/metakernel.tm");
  die_if_failed("furnsh_c(data/metakernel.tm)");
}

/* Clenshaw evaluation of sum c_j T_j(x). */
static inline double cheb(const double *c, int n, double x) {
  double b0 = 0, b1 = 0, b2 = 0;
  for (int j = n - 1; j >= 1; j--) { b0 = 2 * x * b1 - b2 + c[j]; b2 = b1; b1 = b0; }
  return x * b1 - b2 + c[0];
}

/* Coefficients of d/dx of sum c_j T_j (the standard recurrence) into d. */
static inline void cheb_deriv(const double *c, int n, double *d) {
  d[n - 1] = 0;
  if (n > 1) d[n - 2] = 2 * (n - 1) * c[n - 1];
  for (int j = n - 3; j >= 0; j--) d[j] = d[j + 2] + 2 * (j + 1) * c[j + 1];
  d[0] /= 2;
}

/* The DCT of values fx at the n Chebyshev-Gauss nodes x_q =
 * cos(pi (q + 1/2) / n): the coefficients c of the polynomial of degree
 * n - 1 through them. */
static inline void dct(const double *fx, int n, double *c) {
  for (int j = 0; j < n; j++) {
    double s = 0;
    for (int q = 0; q < n; q++) s += fx[q] * cos(M_PI * j * (q + 0.5) / n);
    c[j] = (j == 0 ? 1.0 : 2.0) * s / n;
  }
}

#endif
