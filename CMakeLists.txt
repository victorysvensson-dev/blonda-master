# BLONDA MASTER – Mac-appen. Byggs med JUCE.
#   cmake -B build -G Xcode && cmake --build build --config Release
# Webbversionen byggs separat: web/bygg.sh
cmake_minimum_required(VERSION 3.22)

file(READ "${CMAKE_CURRENT_SOURCE_DIR}/VERSION" MASTER_VERSION)
string(STRIP "${MASTER_VERSION}" MASTER_VERSION)

if(APPLE)
    set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "")
    set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "")
endif()

project(BLONDA_MASTER VERSION ${MASTER_VERSION} LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)

include(FetchContent)
set(FETCHCONTENT_QUIET OFF)
FetchContent_Declare(JUCE GIT_REPOSITORY https://github.com/juce-framework/JUCE.git GIT_TAG 8.0.12 GIT_SHALLOW TRUE)
FetchContent_MakeAvailable(JUCE)

set(MASTER_TEAM "" CACHE STRING "Apples utvecklar-team-id för signering (tomt = osignerat)")
set(MASTER_BUILD "" CACHE STRING "Byggnummer (CFBundleVersion) för App Store/TestFlight; tomt = samma som versionen")
if(MASTER_BUILD STREQUAL "")
    set(MASTER_BUILD "${MASTER_VERSION}")
endif()

juce_add_gui_app(BlondaMaster
    PRODUCT_NAME "BLONDA MASTER"
    COMPANY_NAME "BLONDA"
    COMPANY_WEBSITE "https://blonda.studio"
    BUNDLE_ID "se.blonda.master"
    VERSION "${MASTER_VERSION}"
    BUILD_VERSION "${MASTER_BUILD}"
    # det här kräver App Store Connect av en Mac-app (stör inte det vanliga bygget)
    PLIST_TO_MERGE "<plist version=\"1.0\"><dict><key>LSApplicationCategoryType</key><string>public.app-category.music</string><key>ITSAppUsesNonExemptEncryption</key><false/></dict></plist>"
    ICON_BIG "${CMAKE_CURRENT_SOURCE_DIR}/resurser/ikon.png"
    NEEDS_WEB_BROWSER TRUE
    DEVELOPMENT_TEAM_ID "${MASTER_TEAM}")

target_sources(BlondaMaster PRIVATE app/Main.cpp)
if(APPLE)
    enable_language(OBJCXX)
    target_sources(BlondaMaster PRIVATE app/mac_webbvy.mm)
endif()

juce_add_binary_data(MasterUi SOURCES ui/index.html ui/style.css ui/app.js ui/bridge.js ui/fonts/blonda-mono.woff2)
set_target_properties(MasterUi PROPERTIES POSITION_INDEPENDENT_CODE ON)

target_include_directories(BlondaMaster PRIVATE core)
target_compile_definitions(BlondaMaster PRIVATE
    JUCE_WEB_BROWSER=1
    JUCE_USE_CURL=0
    JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=0
    JUCE_DISPLAY_SPLASH_SCREEN=0
    JUCE_APPLICATION_NAME_STRING="$<TARGET_PROPERTY:BlondaMaster,JUCE_PRODUCT_NAME>"
    JUCE_APPLICATION_VERSION_STRING="$<TARGET_PROPERTY:BlondaMaster,JUCE_VERSION>"
    MASTER_VERSION="${MASTER_VERSION}")
target_link_libraries(BlondaMaster
    PRIVATE MasterUi juce::juce_audio_utils juce::juce_gui_extra
    PUBLIC juce::juce_recommended_config_flags juce::juce_recommended_lto_flags juce::juce_recommended_warning_flags)

# ljudet måste vara optimerat även i Debug, annars hinner inte ljudtråden
if(NOT MSVC)
    set_source_files_properties(app/Main.cpp PROPERTIES COMPILE_OPTIONS "-O3")
endif()
