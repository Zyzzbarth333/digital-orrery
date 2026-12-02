cmake_minimum_required(VERSION 3.16)
project(orrery_spice_ref C)

# CSPICE (NAIF's C toolkit) is not in the repo. Point CSPICE_ROOT at the
# unpacked toolkit (the folder holding include/ and lib/cspice.a).
set(CSPICE_ROOT "$ENV{HOME}/.local/share/naif/cspice" CACHE PATH "CSPICE toolkit root")

if(NOT EXISTS "${CSPICE_ROOT}/lib/cspice.a")
  message(FATAL_ERROR "cspice.a not found under ${CSPICE_ROOT}/lib. "
                      "Download CSPICE (see c/README.md) or pass -DCSPICE_ROOT=...")
endif()

# One tool from <name>.c, linked against CSPICE. Every tool includes
# spice_util.h, which needs ORRERY_PYTHON_DIR: the tools load
# python/data/metakernel.tm (or kernels under python/data/kernels), whose
# paths are relative to python/.
function(spice_tool name)
  add_executable(${name} ${name}.c)
  target_include_directories(${name} PRIVATE "${CSPICE_ROOT}/include")
  target_link_libraries(${name} PRIVATE "${CSPICE_ROOT}/lib/cspice.a" m)
  target_compile_options(${name} PRIVATE -O2 -Wall -Wextra)
  target_compile_definitions(${name} PRIVATE
    ORRERY_PYTHON_DIR="${CMAKE_CURRENT_SOURCE_DIR}/../python")
endfunction()

# The reference fixture for the JavaScript physics tests
# (packages/physics/src/fixtures/spice_reference.json).
spice_tool(orrery_spice_ref)

# The Artemis II reference (docs/validation/artemis2.md): Orion's
# reconstructed trajectory sampled from NAIF's SPK.
spice_tool(artemis2_ref)

# A body's state about another from SPK kernels, as a Horizons-style
# table, for flyby checks with no Horizons reconstruction
# (pipelines/flyby.fetch.mjs).
spice_tool(flyby_ref)

# DE442's Earth and Moon as Chebyshev series for the app
# (docs/physics/ephemerides-and-gm.md).
spice_tool(de_cheb)

# JPL's satellite ephemerides as Chebyshev series for the app's moons
# (docs/frontend/moons.md).
spice_tool(moon_cheb)

# The Earth's orientation for the app (docs/physics/orientation.md):
# NAIF's ITRF93 sampled for pipelines/eop.build.mjs.
spice_tool(earth_orientation)

# SB441's largest asteroids as Chebyshev series for the app
# (docs/frontend/small-bodies.md).
spice_tool(sb_cheb)

# Ten of the Moon's landing sites in J2000 from MOON_ME, for
# packages/physics/src/landingSites.test.mjs (docs/frontend/landing-sites.md).
spice_tool(landing_sites_ref)
