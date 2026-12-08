export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.1"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      apple_health_daily_metrics: {
        Row: {
          active_energy_kcal: number | null
          canonical_attempts: number
          canonical_error: string | null
          canonical_next_attempt_at: string
          canonical_processed: boolean
          canonical_processed_at: string | null
          date: string
          hrv: number | null
          id: string
          resting_hr: number | null
          sleep_duration_seconds: number | null
          source: string
          steps: number | null
          synced_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active_energy_kcal?: number | null
          canonical_attempts?: number
          canonical_error?: string | null
          canonical_next_attempt_at?: string
          canonical_processed?: boolean
          canonical_processed_at?: string | null
          date: string
          hrv?: number | null
          id?: string
          resting_hr?: number | null
          sleep_duration_seconds?: number | null
          source?: string
          steps?: number | null
          synced_at?: string | null
          user_id: string
        }
        Update: {
          active_energy_kcal?: number | null
          canonical_attempts?: number
          canonical_error?: string | null
          canonical_next_attempt_at?: string
          canonical_processed?: boolean
          canonical_processed_at?: string | null
          date?: string
          hrv?: number | null
          id?: string
          resting_hr?: number | null
          sleep_duration_seconds?: number | null
          source?: string
          steps?: number | null
          synced_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      apple_health_workouts: {
        Row: {
          active_energy_kcal: number | null
          avg_hr: number | null
          avg_pace_seconds_per_km: number | null
          canonical_attempts: number
          canonical_error: string | null
          canonical_next_attempt_at: string
          canonical_processed: boolean
          canonical_processed_at: string | null
          created_at: string
          distance_meters: number | null
          duration_seconds: number
          elevation_gain_meters: number | null
          id: string
          max_hr: number | null
          source: string
          source_activity_id: string
          sport_type: string
          start_time: string
          synced_at: string
          user_id: string
          workout_title: string | null
        }
        ComputedFields: never
        Insert: {
          active_energy_kcal?: number | null
          avg_hr?: number | null
          avg_pace_seconds_per_km?: number | null
          canonical_attempts?: number
          canonical_error?: string | null
          canonical_next_attempt_at?: string
          canonical_processed?: boolean
          canonical_processed_at?: string | null
          created_at?: string
          distance_meters?: number | null
          duration_seconds: number
          elevation_gain_meters?: number | null
          id?: string
          max_hr?: number | null
          source?: string
          source_activity_id: string
          sport_type?: string
          start_time: string
          synced_at?: string
          user_id: string
          workout_title?: string | null
        }
        Update: {
          active_energy_kcal?: number | null
          avg_hr?: number | null
          avg_pace_seconds_per_km?: number | null
          canonical_attempts?: number
          canonical_error?: string | null
          canonical_next_attempt_at?: string
          canonical_processed?: boolean
          canonical_processed_at?: string | null
          created_at?: string
          distance_meters?: number | null
          duration_seconds?: number
          elevation_gain_meters?: number | null
          id?: string
          max_hr?: number | null
          source?: string
          source_activity_id?: string
          sport_type?: string
          start_time?: string
          synced_at?: string
          user_id?: string
          workout_title?: string | null
        }
        Relationships: []
      }
      canonical_activities: {
        Row: {
          active_calories: number | null
          activity_type: string
          aerobic_training_effect: number | null
          anaerobic_training_effect: number | null
          avg_cadence: number | null
          avg_hr: number | null
          avg_pace_seconds_per_km: number | null
          created_at: string
          device_name: string | null
          distance_meters: number | null
          duration_seconds: number
          elevation_gain_meters: number | null
          end_time: string | null
          field_provenance: NonNullable<Json>
          id: string
          max_hr: number | null
          name: string | null
          perceived_exertion: number | null
          primary_provider: string
          sources: NonNullable<Json>
          start_time: string
          total_calories: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          active_calories?: number | null
          activity_type?: string
          aerobic_training_effect?: number | null
          anaerobic_training_effect?: number | null
          avg_cadence?: number | null
          avg_hr?: number | null
          avg_pace_seconds_per_km?: number | null
          created_at?: string
          device_name?: string | null
          distance_meters?: number | null
          duration_seconds: number
          elevation_gain_meters?: number | null
          end_time?: string | null
          field_provenance?: NonNullable<Json>
          id?: string
          max_hr?: number | null
          name?: string | null
          perceived_exertion?: number | null
          primary_provider: string
          sources?: NonNullable<Json>
          start_time: string
          total_calories?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          active_calories?: number | null
          activity_type?: string
          aerobic_training_effect?: number | null
          anaerobic_training_effect?: number | null
          avg_cadence?: number | null
          avg_hr?: number | null
          avg_pace_seconds_per_km?: number | null
          created_at?: string
          device_name?: string | null
          distance_meters?: number | null
          duration_seconds?: number
          elevation_gain_meters?: number | null
          end_time?: string | null
          field_provenance?: NonNullable<Json>
          id?: string
          max_hr?: number | null
          name?: string | null
          perceived_exertion?: number | null
          primary_provider?: string
          sources?: NonNullable<Json>
          start_time?: string
          total_calories?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      canonical_daily_metrics: {
        Row: {
          active_calories: number | null
          active_minutes: number | null
          avg_hr: number | null
          awake_seconds: number | null
          body_battery_charged: number | null
          body_battery_drained: number | null
          body_battery_high: number | null
          body_battery_low: number | null
          created_at: string
          date: string
          deep_sleep_seconds: number | null
          field_provenance: NonNullable<Json>
          fitness_level: string | null
          hrv: number | null
          id: string
          light_sleep_seconds: number | null
          max_hr: number | null
          rem_sleep_seconds: number | null
          resting_hr: number | null
          sedentary_minutes: number | null
          sleep_score: number | null
          sources: NonNullable<Json>
          steps: number | null
          stress_level: number | null
          total_calories: number | null
          total_distance_meters: number | null
          total_sleep_seconds: number | null
          updated_at: string
          user_id: string
          vigorous_minutes: number | null
          vo2max: number | null
        }
        ComputedFields: never
        Insert: {
          active_calories?: number | null
          active_minutes?: number | null
          avg_hr?: number | null
          awake_seconds?: number | null
          body_battery_charged?: number | null
          body_battery_drained?: number | null
          body_battery_high?: number | null
          body_battery_low?: number | null
          created_at?: string
          date: string
          deep_sleep_seconds?: number | null
          field_provenance?: NonNullable<Json>
          fitness_level?: string | null
          hrv?: number | null
          id?: string
          light_sleep_seconds?: number | null
          max_hr?: number | null
          rem_sleep_seconds?: number | null
          resting_hr?: number | null
          sedentary_minutes?: number | null
          sleep_score?: number | null
          sources?: NonNullable<Json>
          steps?: number | null
          stress_level?: number | null
          total_calories?: number | null
          total_distance_meters?: number | null
          total_sleep_seconds?: number | null
          updated_at?: string
          user_id: string
          vigorous_minutes?: number | null
          vo2max?: number | null
        }
        Update: {
          active_calories?: number | null
          active_minutes?: number | null
          avg_hr?: number | null
          awake_seconds?: number | null
          body_battery_charged?: number | null
          body_battery_drained?: number | null
          body_battery_high?: number | null
          body_battery_low?: number | null
          created_at?: string
          date?: string
          deep_sleep_seconds?: number | null
          field_provenance?: NonNullable<Json>
          fitness_level?: string | null
          hrv?: number | null
          id?: string
          light_sleep_seconds?: number | null
          max_hr?: number | null
          rem_sleep_seconds?: number | null
          resting_hr?: number | null
          sedentary_minutes?: number | null
          sleep_score?: number | null
          sources?: NonNullable<Json>
          steps?: number | null
          stress_level?: number | null
          total_calories?: number | null
          total_distance_meters?: number | null
          total_sleep_seconds?: number | null
          updated_at?: string
          user_id?: string
          vigorous_minutes?: number | null
          vo2max?: number | null
        }
        Relationships: []
      }
      donations: {
        Row: {
          amount_cents: number
          created_at: string | null
          email: string | null
          id: string
          stripe_session_id: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string | null
          email?: string | null
          id?: string
          stripe_session_id: string
        }
        Update: {
          amount_cents?: number
          created_at?: string | null
          email?: string | null
          id?: string
          stripe_session_id?: string
        }
        Relationships: []
      }
      email_deliveries: {
        Row: {
          delivery_key: string
          first_attempt_at: string
          history_note: string | null
          id: string
          last_error: string | null
          message_type: string
          payload: Json | null
          platform: string
          provider_event_at: string | null
          provider_id: string | null
          provider_status: string | null
          recipient_email: string | null
          sent_at: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          delivery_key: string
          first_attempt_at?: string
          history_note?: string | null
          id?: string
          last_error?: string | null
          message_type?: string
          payload?: Json | null
          platform: string
          provider_event_at?: string | null
          provider_id?: string | null
          provider_status?: string | null
          recipient_email?: string | null
          sent_at?: string | null
          status?: string
          user_id: string
        }
        Update: {
          delivery_key?: string
          first_attempt_at?: string
          history_note?: string | null
          id?: string
          last_error?: string | null
          message_type?: string
          payload?: Json | null
          platform?: string
          provider_event_at?: string | null
          provider_id?: string | null
          provider_status?: string | null
          recipient_email?: string | null
          sent_at?: string | null
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      email_history: {
        Row: {
          error_message: string | null
          id: string
          message_type: string | null
          platform: string
          sent_at: string | null
          status: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          error_message?: string | null
          id?: string
          message_type?: string | null
          platform: string
          sent_at?: string | null
          status?: string | null
          user_id: string
        }
        Update: {
          error_message?: string | null
          id?: string
          message_type?: string | null
          platform?: string
          sent_at?: string | null
          status?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      email_provider_events: {
        Row: {
          event_id: string
          event_type: string
          occurred_at: string
          provider_id: string
          received_at: string
          recipient_email: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          event_type: string
          occurred_at: string
          provider_id: string
          received_at?: string
          recipient_email: string
        }
        Update: {
          event_id?: string
          event_type?: string
          occurred_at?: string
          provider_id?: string
          received_at?: string
          recipient_email?: string
        }
        Relationships: []
      }
      email_suppressions: {
        Row: {
          created_at: string
          event_id: string
          reason: string
          recipient_email: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          reason: string
          recipient_email: string
        }
        Update: {
          created_at?: string
          event_id?: string
          reason?: string
          recipient_email?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_suppressions_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "email_provider_events"
            referencedColumns: ["event_id"]
          },
        ]
      }
      fitness_automation_config: {
        Row: {
          enabled: boolean
          enabled_at: string | null
          id: boolean
          reconciliation_enabled_at: string
        }
        ComputedFields: never
        Insert: {
          enabled?: boolean
          enabled_at?: string | null
          id?: boolean
          reconciliation_enabled_at?: string
        }
        Update: {
          enabled?: boolean
          enabled_at?: string | null
          id?: boolean
          reconciliation_enabled_at?: string
        }
        Relationships: []
      }
      fitness_data_state: {
        Row: {
          revision: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          revision?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          revision?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      fitness_dataset_sync: {
        Row: {
          connection_generation: string
          connection_id: string
          dataset: string
          garmin_user_id: string
          last_attempt_at: string | null
          last_reconciled_at: string | null
          last_success_at: string | null
          live_cursor: string | null
          next_pull_at: string
          next_reconcile_at: string
          pull_error: string | null
          pull_failures: number
          pull_status: string
          reconcile_cursor: string | null
          reconcile_error: string | null
          reconcile_failures: number
          reconcile_status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          connection_generation: string
          connection_id: string
          dataset: string
          garmin_user_id: string
          last_attempt_at?: string | null
          last_reconciled_at?: string | null
          last_success_at?: string | null
          live_cursor?: string | null
          next_pull_at?: string
          next_reconcile_at?: string
          pull_error?: string | null
          pull_failures?: number
          pull_status?: string
          reconcile_cursor?: string | null
          reconcile_error?: string | null
          reconcile_failures?: number
          reconcile_status?: string
          user_id: string
        }
        Update: {
          connection_generation?: string
          connection_id?: string
          dataset?: string
          garmin_user_id?: string
          last_attempt_at?: string | null
          last_reconciled_at?: string | null
          last_success_at?: string | null
          live_cursor?: string | null
          next_pull_at?: string
          next_reconcile_at?: string
          pull_error?: string | null
          pull_failures?: number
          pull_status?: string
          reconcile_cursor?: string | null
          reconcile_error?: string | null
          reconcile_failures?: number
          reconcile_status?: string
          user_id?: string
        }
        Relationships: []
      }
      fitness_operation_leases: {
        Row: {
          expires_at: string
          key: string
          owner: string
        }
        ComputedFields: never
        Insert: {
          expires_at: string
          key: string
          owner: string
        }
        Update: {
          expires_at?: string
          key?: string
          owner?: string
        }
        Relationships: []
      }
      fitness_recovery_audit: {
        Row: {
          action: string
          actor_id: string | null
          completed_at: string | null
          created_at: string
          id: string
          reason: string
          status: string
          target_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          reason: string
          status?: string
          target_id: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          completed_at?: string | null
          created_at?: string
          id?: string
          reason?: string
          status?: string
          target_id?: string
        }
        Relationships: []
      }
      fitness_scheduler_incidents: {
        Row: {
          created_at: string
          id: string
          recovered_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          recovered_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          recovered_at?: string | null
        }
        Relationships: []
      }
      fitness_scheduler_runs: {
        Row: {
          completed_at: string | null
          component: string
          id: string
          source: string
          started_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          component: string
          id?: string
          source: string
          started_at?: string
          status?: string
        }
        Update: {
          completed_at?: string | null
          component?: string
          id?: string
          source?: string
          started_at?: string
          status?: string
        }
        Relationships: []
      }
      fitness_source_records: {
        Row: {
          canonical_activity_id: string | null
          data: NonNullable<Json>
          field_observed_at: NonNullable<Json>
          id: string
          kind: string
          observed_at: string
          provider: string
          received_at: string
          source_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          canonical_activity_id?: string | null
          data: NonNullable<Json>
          field_observed_at?: NonNullable<Json>
          id?: string
          kind: string
          observed_at?: string
          provider: string
          received_at?: string
          source_id: string
          user_id: string
        }
        Update: {
          canonical_activity_id?: string | null
          data?: NonNullable<Json>
          field_observed_at?: NonNullable<Json>
          id?: string
          kind?: string
          observed_at?: string
          provider?: string
          received_at?: string
          source_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "fitness_source_records_canonical_activity_id_fkey"
            columns: ["canonical_activity_id"]
            isOneToOne: false
            referencedRelation: "canonical_activities"
            referencedColumns: ["id"]
          },
        ]
      }
      fitness_sync_coverage: {
        Row: {
          date: string
          provider: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          date: string
          provider: string
          user_id: string
        }
        Update: {
          date?: string
          provider?: string
          user_id?: string
        }
        Relationships: []
      }
      fitness_sync_jobs: {
        Row: {
          completed_at: string | null
          connection_generation: string
          connection_id: string
          error_code: string | null
          expires_at: string
          garmin_user_id: string
          id: string
          mode: string
          owner: string
          started_at: string
          status: string
          usable: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          connection_generation: string
          connection_id: string
          error_code?: string | null
          expires_at?: string
          garmin_user_id: string
          id?: string
          mode: string
          owner: string
          started_at?: string
          status?: string
          usable?: boolean
          user_id: string
        }
        Update: {
          completed_at?: string | null
          connection_generation?: string
          connection_id?: string
          error_code?: string | null
          expires_at?: string
          garmin_user_id?: string
          id?: string
          mode?: string
          owner?: string
          started_at?: string
          status?: string
          usable?: boolean
          user_id?: string
        }
        Relationships: []
      }
      fitness_sync_windows: {
        Row: {
          dataset: string
          error_code: string | null
          job_id: string
          phase: string
          records_imported: number
          status: string
          window_end: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          dataset: string
          error_code?: string | null
          job_id: string
          phase: string
          records_imported?: number
          status: string
          window_end: string
          window_start: string
        }
        Update: {
          dataset?: string
          error_code?: string | null
          job_id?: string
          phase?: string
          records_imported?: number
          status?: string
          window_end?: string
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "fitness_sync_windows_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "fitness_sync_jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      garmin_webhook_deliveries: {
        Row: {
          attempts: number
          created_at: string | null
          error_message: string | null
          garmin_user_id: string
          id: string
          next_attempt_at: string
          payload: NonNullable<Json>
          processed: boolean | null
          processed_at: string | null
          processing_status: string
          quarantine_reason: string | null
          updated_at: string | null
          user_id: string | null
          webhook_type: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string | null
          error_message?: string | null
          garmin_user_id: string
          id?: string
          next_attempt_at?: string
          payload: NonNullable<Json>
          processed?: boolean | null
          processed_at?: string | null
          processing_status?: string
          quarantine_reason?: string | null
          updated_at?: string | null
          user_id?: string | null
          webhook_type: string
        }
        Update: {
          attempts?: number
          created_at?: string | null
          error_message?: string | null
          garmin_user_id?: string
          id?: string
          next_attempt_at?: string
          payload?: NonNullable<Json>
          processed?: boolean | null
          processed_at?: string | null
          processing_status?: string
          quarantine_reason?: string | null
          updated_at?: string | null
          user_id?: string | null
          webhook_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "garmin_webhook_deliveries_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      generated_plans: {
        Row: {
          analysis_json: NonNullable<Json>
          created_at: string | null
          id: string
          input_version: string | null
          insights_json: Json | null
          plan_json: NonNullable<Json>
          user_id: string
          week_start_date: string | null
        }
        ComputedFields: never
        Insert: {
          analysis_json: NonNullable<Json>
          created_at?: string | null
          id?: string
          input_version?: string | null
          insights_json?: Json | null
          plan_json: NonNullable<Json>
          user_id: string
          week_start_date?: string | null
        }
        Update: {
          analysis_json?: NonNullable<Json>
          created_at?: string | null
          id?: string
          input_version?: string | null
          insights_json?: Json | null
          plan_json?: NonNullable<Json>
          user_id?: string
          week_start_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "generated_plans_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_attempts: {
        Row: {
          created_at: string | null
          error_code: string | null
          error_message: string | null
          flow_id: string
          id: string
          metadata: Json | null
          platform: string
          status: string
          step: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          error_code?: string | null
          error_message?: string | null
          flow_id: string
          id?: string
          metadata?: Json | null
          platform: string
          status: string
          step: string
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          error_code?: string | null
          error_message?: string | null
          flow_id?: string
          id?: string
          metadata?: Json | null
          platform?: string
          status?: string
          step?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "oauth_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_history: {
        Row: {
          analysis_json: Json | null
          created_at: string | null
          id: string
          input_version: string | null
          insights_json: Json | null
          plan_json: NonNullable<Json>
          user_id: string
          week_start_date: string
        }
        ComputedFields: never
        Insert: {
          analysis_json?: Json | null
          created_at?: string | null
          id?: string
          input_version?: string | null
          insights_json?: Json | null
          plan_json: NonNullable<Json>
          user_id: string
          week_start_date: string
        }
        Update: {
          analysis_json?: Json | null
          created_at?: string | null
          id?: string
          input_version?: string | null
          insights_json?: Json | null
          plan_json?: NonNullable<Json>
          user_id?: string
          week_start_date?: string
        }
        Relationships: []
      }
      plan_modifications: {
        Row: {
          adjusted_mileage: number
          concerns: string[]
          created_at: string | null
          id: string
          original_mileage: number
          phase: string
          recovery_adjustment: number
          user_id: string
          week_start_date: string
        }
        ComputedFields: never
        Insert: {
          adjusted_mileage: number
          concerns: string[]
          created_at?: string | null
          id?: string
          original_mileage: number
          phase: string
          recovery_adjustment: number
          user_id: string
          week_start_date: string
        }
        Update: {
          adjusted_mileage?: number
          concerns?: string[]
          created_at?: string | null
          id?: string
          original_mileage?: number
          phase?: string
          recovery_adjustment?: number
          user_id?: string
          week_start_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "plan_modifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_connections: {
        Row: {
          created_at: string | null
          expires_at: string | null
          garmin_user_id: string | null
          id: string
          iv: string
          platform: string
          status: string | null
          sync_generation: string
          tokens_encrypted: string
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          expires_at?: string | null
          garmin_user_id?: string | null
          id?: string
          iv: string
          platform: string
          status?: string | null
          sync_generation?: string
          tokens_encrypted: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          expires_at?: string | null
          garmin_user_id?: string | null
          id?: string
          iv?: string
          platform?: string
          status?: string | null
          sync_generation?: string
          tokens_encrypted?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      training_configs: {
        Row: {
          created_at: string | null
          current_weekly_mileage: number | null
          custom_distance_miles: number | null
          email_day: string | null
          email_enabled: boolean | null
          email_time: string | null
          experience_level: string | null
          goal_category: string
          goal_date: string | null
          goal_target: string | null
          goal_time_minutes: number | null
          goal_type: string
          intensity_preference: string | null
          preferred_long_run_day: string | null
          race_name: string | null
          runs_per_week: number | null
          taper_weeks: number
          target_weekly_mileage: number | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          current_weekly_mileage?: number | null
          custom_distance_miles?: number | null
          email_day?: string | null
          email_enabled?: boolean | null
          email_time?: string | null
          experience_level?: string | null
          goal_category: string
          goal_date?: string | null
          goal_target?: string | null
          goal_time_minutes?: number | null
          goal_type: string
          intensity_preference?: string | null
          preferred_long_run_day?: string | null
          race_name?: string | null
          runs_per_week?: number | null
          taper_weeks?: number
          target_weekly_mileage?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          current_weekly_mileage?: number | null
          custom_distance_miles?: number | null
          email_day?: string | null
          email_enabled?: boolean | null
          email_time?: string | null
          experience_level?: string | null
          goal_category?: string
          goal_date?: string | null
          goal_target?: string | null
          goal_time_minutes?: number | null
          goal_type?: string
          intensity_preference?: string | null
          preferred_long_run_day?: string | null
          race_name?: string | null
          runs_per_week?: number | null
          taper_weeks?: number
          target_weekly_mileage?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "training_configs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "user_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_profiles: {
        Row: {
          created_at: string | null
          distance_unit: string
          email: string
          id: string
          name: string
          onboarding_completed_at: string | null
          onboarding_status: string | null
          preferred_platform: string | null
          strava_retired_at: string | null
          timezone: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          distance_unit?: string
          email: string
          id: string
          name: string
          onboarding_completed_at?: string | null
          onboarding_status?: string | null
          preferred_platform?: string | null
          strava_retired_at?: string | null
          timezone?: string | null
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          distance_unit?: string
          email?: string
          id?: string
          name?: string
          onboarding_completed_at?: string | null
          onboarding_status?: string | null
          preferred_platform?: string | null
          strava_retired_at?: string | null
          timezone?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      webhook_attempts: {
        Row: {
          created_at: string | null
          duration_ms: number | null
          error_code: string | null
          error_message: string | null
          flow_id: string
          id: string
          metadata: Json | null
          status: string
          step: string
          stripe_event_id: string | null
          stripe_event_type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          duration_ms?: number | null
          error_code?: string | null
          error_message?: string | null
          flow_id: string
          id?: string
          metadata?: Json | null
          status: string
          step: string
          stripe_event_id?: string | null
          stripe_event_type: string
        }
        Update: {
          created_at?: string | null
          duration_ms?: number | null
          error_code?: string | null
          error_message?: string | null
          flow_id?: string
          id?: string
          metadata?: Json | null
          status?: string
          step?: string
          stripe_event_id?: string | null
          stripe_event_type?: string
        }
        Relationships: []
      }
      workout_feedback: {
        Row: {
          completed: boolean
          created_at: string
          felt: string | null
          id: string
          notes: string | null
          rpe: number | null
          user_id: string
          workout_id: string
        }
        ComputedFields: never
        Insert: {
          completed?: boolean
          created_at?: string
          felt?: string | null
          id?: string
          notes?: string | null
          rpe?: number | null
          user_id: string
          workout_id: string
        }
        Update: {
          completed?: boolean
          created_at?: string
          felt?: string | null
          id?: string
          notes?: string | null
          rpe?: number | null
          user_id?: string
          workout_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      acquire_fitness_lease: {
        Args: { p_key: string; p_owner: string; p_seconds?: number }
        Returns: boolean
      }
      assert_fitness_sync_owner: {
        Args: { p_job_id: string; p_owner: string }
        Returns: {
          completed_at: string | null
          connection_generation: string
          connection_id: string
          error_code: string | null
          expires_at: string
          garmin_user_id: string
          id: string
          mode: string
          owner: string
          started_at: string
          status: string
          usable: boolean
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "fitness_sync_jobs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      claim_fitness_sync: {
        Args: { p_mode: string; p_owner: string; p_user_id: string }
        Returns: {
          completed_at: string | null
          connection_generation: string
          connection_id: string
          error_code: string | null
          expires_at: string
          garmin_user_id: string
          id: string
          mode: string
          owner: string
          started_at: string
          status: string
          usable: boolean
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "fitness_sync_jobs"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      classify_garmin_backlog: { Args: { p_limit?: number }; Returns: Json }
      classify_garmin_backlog_records: {
        Args: { p_limit?: number }
        Returns: Json
      }
      commit_fitness_sync_window: {
        Args: {
          p_dataset: string
          p_end: string
          p_job_id: string
          p_owner: string
          p_phase: string
          p_records: Json
          p_start: string
        }
        Returns: undefined
      }
      complete_fitness_email: {
        Args: { p_delivery_id: string; p_owner: string; p_provider_id: string }
        Returns: undefined
      }
      configure_fitness_automation: {
        Args: {
          p_cron_secret: string
          p_enabled: boolean
          p_webhook_secret: string
        }
        Returns: undefined
      }
      email_event_priority: { Args: { p_type: string }; Returns: number }
      fail_fitness_sync_window: {
        Args: {
          p_dataset: string
          p_end: string
          p_error: string
          p_job_id: string
          p_owner: string
          p_phase: string
          p_recent_push: boolean
          p_retry_seconds?: number
          p_start: string
        }
        Returns: undefined
      }
      finish_fitness_sync: {
        Args: {
          p_fatal?: boolean
          p_had_errors: boolean
          p_job_id: string
          p_owner: string
          p_usable: boolean
        }
        Returns: {
          completed_at: string | null
          connection_generation: string
          connection_id: string
          error_code: string | null
          expires_at: string
          garmin_user_id: string
          id: string
          mode: string
          owner: string
          started_at: string
          status: string
          usable: boolean
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "fitness_sync_jobs"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      fitness_automation_status: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fitness_dataset_sync_health: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fitness_email_transport_health: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fitness_ingestion_health: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fitness_provider_rank: {
        Args: { field: string; provider: string }
        Returns: number
      }
      fitness_reconciliation_due: {
        Args: { p_limit?: number }
        Returns: {
          user_id: string
        }[]
      }
      fitness_scheduler_health: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fitness_scheduler_health_v2: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      fitness_scheduler_incident: {
        Args: { p_unhealthy: boolean }
        Returns: string
      }
      fitness_user_source_status: { Args: { p_user_id: string }; Returns: Json }
      fitness_user_sync_status: { Args: { p_user_id: string }; Returns: Json }
      fitness_webhook_signing_secret: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      get_pending_garmin_batch: {
        Args: { p_limit?: number }
        Returns: {
          attempts: number
          created_at: string | null
          error_message: string | null
          garmin_user_id: string
          id: string
          next_attempt_at: string
          payload: NonNullable<Json>
          processed: boolean | null
          processed_at: string | null
          processing_status: string
          quarantine_reason: string | null
          updated_at: string | null
          user_id: string | null
          webhook_type: string
        }[]
        SetofOptions: {
          from: "*"
          to: "garmin_webhook_deliveries"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      ignore_unavailable_garmin_stress: {
        Args: { p_ids?: string[]; p_limit: number }
        Returns: number
      }
      ingest_garmin_batch: { Args: { p_items: Json }; Returns: Json }
      ingest_garmin_batch_records: { Args: { p_items: Json }; Returns: Json }
      invoke_fitness_job: { Args: { p_component: string }; Returns: number }
      note_fitness_sync_error: {
        Args: { p_code: string; p_job_id: string; p_owner: string }
        Returns: undefined
      }
      prepare_fitness_email_send: {
        Args: { p_delivery_id: string; p_owner: string }
        Returns: boolean
      }
      record_fitness_email_event: {
        Args: {
          p_event_id: string
          p_occurred_at: string
          p_provider_id: string
          p_recipient: string
          p_type: string
        }
        Returns: undefined
      }
      release_fitness_lease: {
        Args: { p_key: string; p_owner: string }
        Returns: undefined
      }
      requeue_fitness_upload: {
        Args: {
          p_actor: string
          p_id: string
          p_kind: string
          p_reason: string
        }
        Returns: undefined
      }
      save_refreshed_fitness_tokens: {
        Args: {
          p_connection_id: string
          p_expires_at: string
          p_iv: string
          p_owner: string
          p_previous: string
          p_tokens_encrypted: string
          p_user_id: string
        }
        Returns: undefined
      }
      upsert_fitness_source: {
        Args: {
          p_data: Json
          p_kind: string
          p_observed_at?: string
          p_provider: string
          p_source_id: string
          p_user_id: string
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
