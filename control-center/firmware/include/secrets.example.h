#pragma once

// Copy this file to secrets.h and keep the real values out of version control.
#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"
#define DEVICE_ID "robot-arm-esp32-001"

// Reserve this address in the router before enabling it to avoid IP conflicts.
#define USE_STATIC_IP true
#define STATIC_IP "192.168.0.123"
#define GATEWAY_IP "192.168.0.1"
#define SUBNET_MASK "255.255.255.0"
#define PRIMARY_DNS "1.1.1.1"
#define SECONDARY_DNS "8.8.8.8"
