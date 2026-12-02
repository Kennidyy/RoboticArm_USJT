#pragma once
#include <cstdint>
using pcnt_unit_handle_t = void*;
using pcnt_channel_handle_t = void*;
struct pcnt_unit_config_t { int low_limit, high_limit; };
struct pcnt_chan_config_t { int edge_gpio_num, level_gpio_num; };
struct pcnt_glitch_filter_config_t { uint32_t max_glitch_ns; };
constexpr int ESP_OK = 0;
constexpr int PCNT_CHANNEL_EDGE_ACTION_INCREASE = 1, PCNT_CHANNEL_EDGE_ACTION_HOLD = 0;
inline int pcnt_new_unit(pcnt_unit_config_t*, pcnt_unit_handle_t*) { return ESP_OK; }
inline int pcnt_new_channel(pcnt_unit_handle_t, pcnt_chan_config_t*, pcnt_channel_handle_t*) { return ESP_OK; }
inline int pcnt_channel_set_edge_action(pcnt_channel_handle_t, int, int) { return ESP_OK; }
inline int pcnt_unit_set_glitch_filter(pcnt_unit_handle_t, pcnt_glitch_filter_config_t*) { return ESP_OK; }
inline int pcnt_unit_enable(pcnt_unit_handle_t) { return ESP_OK; }
inline int pcnt_unit_clear_count(pcnt_unit_handle_t) { return ESP_OK; }
inline int pcnt_unit_start(pcnt_unit_handle_t) { return ESP_OK; }
inline int pcnt_unit_stop(pcnt_unit_handle_t) { return ESP_OK; }
inline int pcnt_unit_get_count(pcnt_unit_handle_t, int* pulses) { *pulses = 100; return ESP_OK; }
