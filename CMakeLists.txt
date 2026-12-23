# BLONDA MASTER – Mac-appen. Byggs med JUCE.
#   cmake -B build -G Xcode && cmake --build build --config Release
# Webbversionen byggs separat: web/bygg.sh
cmake_minimum_required(VERSION 3.22)

file(READ "${CMAKE_CURRENT_SOURCE_DIR}/VERSION" MASTER_VERSION)
string(STRIP "${MASTER_VERSION}" MASTER_VERSION)

# iPad:  cmake -B build-ios -G Xcode -DCMAKE_SYSTEM_NAME=iOS
if(CMAKE_SYSTEM_NAME STREQUAL "iOS")
    set(CMAKE_OSX_DEPLOYMENT_TARGET "15.0" CACHE STRING "")
    set(MASTER_IKON "${CMAKE_CURRENT_SOURCE_DIR}/resurser/ikon_ios.png")   # App Store tar inte emot genomskinliga ikoner för iOS
elseif(APPLE)
    set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "")
    set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "")
    set(MASTER_IKON "${CMAKE_CURRENT_SOURCE_DIR}/resurser/ikon.png")
else()
    set(MASTER_IKON "${CMAKE_CURRENT_SOURCE_DIR}/resurser/ikon.png")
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
    PLIST_TO_MERGE "<plist version=\"1.0\"><dict><key>LSApplicationCategoryType</key><string>public.app-category.music</string><key>ITSAppUsesNonExemptEncryption</key><false/><key>CFBundleDocumentTypes</key><array><dict><key>CFBundleTypeName</key><string>BLONDA MASTER session</string><key>CFBundleTypeRole</key><string>Editor</string><key>LSHandlerRank</key><string>Owner</string><key>LSItemContentTypes</key><array><string>se.blonda.master.session</string></array></dict></array><key>UTExportedTypeDeclarations</key><array><dict><key>UTTypeIdentifier</key><string>se.blonda.master.session</string><key>UTTypeDescription</key><string>BLONDA MASTER session</string><key>UTTypeConformsTo</key><array><string>public.data</string></array><key>UTTypeTagSpecification</key><dict><key>public.filename-extension</key><array><string>blondamaster</string></array></dict></dict></array></dict></plist>"
    ICON_BIG "${MASTER_IKON}"
    NEEDS_WEB_BROWSER TRUE
    # iPad (påverkar inte Mac-bygget): ljudet fortsätter i bakgrunden, alla riktningar, exporterade filer syns i Filer
    BACKGROUND_AUDIO_ENABLED TRUE
    STATUS_BAR_HIDDEN TRUE
    REQUIRES_FULL_SCREEN TRUE
    IPAD_SCREEN_ORIENTATIONS UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight
    IPHONE_SCREEN_ORIENTATIONS UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight
    TARGETED_DEVICE_FAMILY "1,2"
    FILE_SHARING_ENABLED TRUE
    DOCUMENT_BROWSER_ENABLED TRUE
    DEVELOPMENT_TEAM_ID "${MASTER_TEAM}")

target_sources(BlondaMaster PRIVATE app/Main.cpp)
if(CMAKE_SYSTEM_NAME STREQUAL "iOS")
    enable_language(OBJCXX)
    target_sources(BlondaMaster PRIVATE app/ios_webbvy.mm)
elseif(APPLE)
    enable_language(OBJCXX)
    target_sources(BlondaMaster PRIVATE app/mac_webbvy.mm)
endif()

# TestFlight för iPad från bygget (.github/workflows/bygg.yml): App Store-signering med körningens profil
set(MASTER_PROFIL "" CACHE STRING "App Store-profil för iOS-appen (bygget)")
if(CMAKE_SYSTEM_NAME STREQUAL "iOS" AND NOT MASTER_PROFIL STREQUAL "")
    set_target_properties(BlondaMaster PROPERTIES
        XCODE_ATTRIBUTE_CODE_SIGN_STYLE Manual
        XCODE_ATTRIBUTE_DEVELOPMENT_TEAM "${MASTER_TEAM}"
        XCODE_ATTRIBUTE_CODE_SIGN_IDENTITY "Apple Distribution"
        XCODE_ATTRIBUTE_PROVISIONING_PROFILE_SPECIFIER "${MASTER_PROFIL}")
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
# Arkiv för App Store/TestFlight (Xcode): bara appen ska in, inte det statiska biblioteket med gränssnittet
set_target_properties(MasterUi PROPERTIES XCODE_ATTRIBUTE_SKIP_INSTALL YES)
