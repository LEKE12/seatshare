export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      admin_audit_log: {
        Row: {
          action: string;
          admin_id: string | null;
          created_at: string;
          details: Json | null;
          id: string;
          target_id: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          admin_id?: string | null;
          created_at?: string;
          details?: Json | null;
          id?: string;
          target_id: string;
        };
        Update: {
          action?: string;
          admin_id?: string | null;
          created_at?: string;
          details?: Json | null;
          id?: string;
          target_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "admin_audit_log_admin_id_fkey";
            columns: ["admin_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "admin_audit_log_admin_id_fkey";
            columns: ["admin_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      boarding_attempts: {
        Row: {
          attempted_at: string;
          id: number;
          instance_id: string;
          ok: boolean;
        };
        ComputedFields: never;
        Insert: {
          attempted_at: string;
          id?: number;
          instance_id: string;
          ok: boolean;
        };
        Update: {
          attempted_at?: string;
          id?: number;
          instance_id?: string;
          ok?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "boarding_attempts_instance_id_fkey";
            columns: ["instance_id"];
            isOneToOne: false;
            referencedRelation: "trip_instances";
            referencedColumns: ["id"];
          },
        ];
      };
      bookings: {
        Row: {
          boarded_at: string | null;
          boarding_code: string | null;
          booking_fee_kobo: number;
          cancel_refund_tier: string | null;
          cancelled_at: string | null;
          company_id: string | null;
          created_at: string;
          dispute_outcome: string | null;
          dispute_resolved_at: string | null;
          disputed_at: string | null;
          dropoff_position: number;
          dropped_at: string | null;
          hold_expires_at: string;
          id: string;
          no_show_at: string | null;
          passenger_id: string;
          payment_id: string;
          pickup_position: number;
          refunded_before_release: boolean;
          released_at: string | null;
          reminded_15_at: string | null;
          reminded_60_at: string | null;
          request_expires_at: string | null;
          seat_price_kobo: number;
          segment_m: number;
          status: string;
          subsidy_kobo: number;
          subsidy_released_kobo: number;
          trip_instance_id: string;
        };
        ComputedFields: never;
        Insert: {
          boarded_at?: string | null;
          boarding_code?: string | null;
          booking_fee_kobo: number;
          cancel_refund_tier?: string | null;
          cancelled_at?: string | null;
          company_id?: string | null;
          created_at?: string;
          dispute_outcome?: string | null;
          dispute_resolved_at?: string | null;
          disputed_at?: string | null;
          dropoff_position: number;
          dropped_at?: string | null;
          hold_expires_at: string;
          id?: string;
          no_show_at?: string | null;
          passenger_id: string;
          payment_id: string;
          pickup_position: number;
          refunded_before_release?: boolean;
          released_at?: string | null;
          reminded_15_at?: string | null;
          reminded_60_at?: string | null;
          request_expires_at?: string | null;
          seat_price_kobo: number;
          segment_m: number;
          status?: string;
          subsidy_kobo?: number;
          subsidy_released_kobo?: number;
          trip_instance_id: string;
        };
        Update: {
          boarded_at?: string | null;
          boarding_code?: string | null;
          booking_fee_kobo?: number;
          cancel_refund_tier?: string | null;
          cancelled_at?: string | null;
          company_id?: string | null;
          created_at?: string;
          dispute_outcome?: string | null;
          dispute_resolved_at?: string | null;
          disputed_at?: string | null;
          dropoff_position?: number;
          dropped_at?: string | null;
          hold_expires_at?: string;
          id?: string;
          no_show_at?: string | null;
          passenger_id?: string;
          payment_id?: string;
          pickup_position?: number;
          refunded_before_release?: boolean;
          released_at?: string | null;
          reminded_15_at?: string | null;
          reminded_60_at?: string | null;
          request_expires_at?: string | null;
          seat_price_kobo?: number;
          segment_m?: number;
          status?: string;
          subsidy_kobo?: number;
          subsidy_released_kobo?: number;
          trip_instance_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bookings_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_passenger_id_fkey";
            columns: ["passenger_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "bookings_passenger_id_fkey";
            columns: ["passenger_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_payment_id_fkey";
            columns: ["payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bookings_trip_instance_id_fkey";
            columns: ["trip_instance_id"];
            isOneToOne: false;
            referencedRelation: "trip_instances";
            referencedColumns: ["id"];
          },
        ];
      };
      companies: {
        Row: {
          billing_mode: string;
          created_at: string;
          email_domains: string[];
          id: string;
          invite_code: string | null;
          invite_code_enabled: boolean;
          low_balance_warned_at: string | null;
          monthly_fee_kobo: number;
          name: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          billing_mode: string;
          created_at?: string;
          email_domains?: string[];
          id?: string;
          invite_code?: string | null;
          invite_code_enabled?: boolean;
          low_balance_warned_at?: string | null;
          monthly_fee_kobo: number;
          name: string;
          status?: string;
        };
        Update: {
          billing_mode?: string;
          created_at?: string;
          email_domains?: string[];
          id?: string;
          invite_code?: string | null;
          invite_code_enabled?: boolean;
          low_balance_warned_at?: string | null;
          monthly_fee_kobo?: number;
          name?: string;
          status?: string;
        };
        Relationships: [];
      };
      company_email_codes: {
        Row: {
          code_hash: string;
          company_id: string;
          created_at: string;
          email: string;
          expires_at: string;
          id: string;
          used_at: string | null;
          user_id: string;
          wrong_tries: number;
        };
        ComputedFields: never;
        Insert: {
          code_hash: string;
          company_id: string;
          created_at?: string;
          email: string;
          expires_at: string;
          id?: string;
          used_at?: string | null;
          user_id: string;
          wrong_tries?: number;
        };
        Update: {
          code_hash?: string;
          company_id?: string;
          created_at?: string;
          email?: string;
          expires_at?: string;
          id?: string;
          used_at?: string | null;
          user_id?: string;
          wrong_tries?: number;
        };
        Relationships: [
          {
            foreignKeyName: "company_email_codes_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_email_codes_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "company_email_codes_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      company_invites: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          company_id: string;
          created_at: string;
          email: string;
          expires_at: string;
          invited_by: string;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          company_id: string;
          created_at?: string;
          email: string;
          expires_at: string;
          invited_by: string;
          token_hash: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          company_id?: string;
          created_at?: string;
          email?: string;
          expires_at?: string;
          invited_by?: string;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "company_invites_accepted_by_fkey";
            columns: ["accepted_by"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "company_invites_accepted_by_fkey";
            columns: ["accepted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_invites_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_invites_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "company_invites_invited_by_fkey";
            columns: ["invited_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      company_invoices: {
        Row: {
          amount_due_kobo: number;
          company_id: string;
          due_at: string;
          fee_kobo: number;
          id: string;
          issued_at: string;
          month: string;
          notified_at: string | null;
          paid_at: string | null;
          paid_from_prepaid_kobo: number;
          status: string;
          subsidy_kobo: number;
          total_kobo: number;
        };
        ComputedFields: never;
        Insert: {
          amount_due_kobo: number;
          company_id: string;
          due_at: string;
          fee_kobo: number;
          id?: string;
          issued_at: string;
          month: string;
          notified_at?: string | null;
          paid_at?: string | null;
          paid_from_prepaid_kobo?: number;
          status: string;
          subsidy_kobo: number;
          total_kobo: number;
        };
        Update: {
          amount_due_kobo?: number;
          company_id?: string;
          due_at?: string;
          fee_kobo?: number;
          id?: string;
          issued_at?: string;
          month?: string;
          notified_at?: string | null;
          paid_at?: string | null;
          paid_from_prepaid_kobo?: number;
          status?: string;
          subsidy_kobo?: number;
          total_kobo?: number;
        };
        Relationships: [
          {
            foreignKeyName: "company_invoices_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
        ];
      };
      company_members: {
        Row: {
          company_id: string;
          joined_at: string;
          joined_via: string;
          removed_at: string | null;
          role: string;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          company_id: string;
          joined_at?: string;
          joined_via: string;
          removed_at?: string | null;
          role: string;
          status?: string;
          user_id: string;
        };
        Update: {
          company_id?: string;
          joined_at?: string;
          joined_via?: string;
          removed_at?: string | null;
          role?: string;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "company_members_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "company_members_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      company_payments: {
        Row: {
          amount_kobo: number;
          company_id: string;
          created_at: string;
          failure_reason: string | null;
          id: string;
          invoice_id: string | null;
          kind: string;
          note: string | null;
          paid_at: string | null;
          provider: string;
          reference: string;
          started_by: string | null;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          amount_kobo: number;
          company_id: string;
          created_at?: string;
          failure_reason?: string | null;
          id?: string;
          invoice_id?: string | null;
          kind: string;
          note?: string | null;
          paid_at?: string | null;
          provider: string;
          reference: string;
          started_by?: string | null;
          status?: string;
        };
        Update: {
          amount_kobo?: number;
          company_id?: string;
          created_at?: string;
          failure_reason?: string | null;
          id?: string;
          invoice_id?: string | null;
          kind?: string;
          note?: string | null;
          paid_at?: string | null;
          provider?: string;
          reference?: string;
          started_by?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "company_payments_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_payments_invoice_id_fkey";
            columns: ["invoice_id"];
            isOneToOne: false;
            referencedRelation: "company_invoices";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "company_payments_started_by_fkey";
            columns: ["started_by"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "company_payments_started_by_fkey";
            columns: ["started_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      company_subsidy_rules: {
        Row: {
          allowed_days: number[] | null;
          allowed_place_ids: string[] | null;
          amount_kobo: number | null;
          company_id: string;
          kind: string;
          monthly_cap_kobo: number | null;
          percent: number | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          allowed_days?: number[] | null;
          allowed_place_ids?: string[] | null;
          amount_kobo?: number | null;
          company_id: string;
          kind?: string;
          monthly_cap_kobo?: number | null;
          percent?: number | null;
          updated_at?: string;
        };
        Update: {
          allowed_days?: number[] | null;
          allowed_place_ids?: string[] | null;
          amount_kobo?: number | null;
          company_id?: string;
          kind?: string;
          monthly_cap_kobo?: number | null;
          percent?: number | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "company_subsidy_rules_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: true;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
        ];
      };
      conversations: {
        Row: {
          created_at: string;
          driver_id: string;
          id: string;
          last_message_at: string | null;
          passenger_id: string;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          driver_id: string;
          id?: string;
          last_message_at?: string | null;
          passenger_id: string;
          trip_id: string;
        };
        Update: {
          created_at?: string;
          driver_id?: string;
          id?: string;
          last_message_at?: string | null;
          passenger_id?: string;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "conversations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "conversations_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_passenger_id_fkey";
            columns: ["passenger_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "conversations_passenger_id_fkey";
            columns: ["passenger_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_trip_id_fkey";
            columns: ["trip_id"];
            isOneToOne: false;
            referencedRelation: "trips";
            referencedColumns: ["id"];
          },
        ];
      };
      driver_applications: {
        Row: {
          bank_account_name: string | null;
          bank_account_number: string | null;
          bank_code: string | null;
          bank_verified_at: string | null;
          colour: string | null;
          created_at: string;
          id: string;
          licence_expiry: string | null;
          licence_number: string | null;
          licence_verified_at: string | null;
          make: string | null;
          model: string | null;
          payout_bounce_cleared_at: string | null;
          paystack_recipient_code: string | null;
          plate: string | null;
          rejection_reason: string | null;
          reviewed_at: string | null;
          reviewed_by: string | null;
          seats: number | null;
          status: Database["public"]["Enums"]["application_status"];
          submitted_at: string | null;
          updated_at: string;
          user_id: string;
          year: number | null;
        };
        ComputedFields: never;
        Insert: {
          bank_account_name?: string | null;
          bank_account_number?: string | null;
          bank_code?: string | null;
          bank_verified_at?: string | null;
          colour?: string | null;
          created_at?: string;
          id?: string;
          licence_expiry?: string | null;
          licence_number?: string | null;
          licence_verified_at?: string | null;
          make?: string | null;
          model?: string | null;
          payout_bounce_cleared_at?: string | null;
          paystack_recipient_code?: string | null;
          plate?: string | null;
          rejection_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          seats?: number | null;
          status?: Database["public"]["Enums"]["application_status"];
          submitted_at?: string | null;
          updated_at?: string;
          user_id: string;
          year?: number | null;
        };
        Update: {
          bank_account_name?: string | null;
          bank_account_number?: string | null;
          bank_code?: string | null;
          bank_verified_at?: string | null;
          colour?: string | null;
          created_at?: string;
          id?: string;
          licence_expiry?: string | null;
          licence_number?: string | null;
          licence_verified_at?: string | null;
          make?: string | null;
          model?: string | null;
          payout_bounce_cleared_at?: string | null;
          paystack_recipient_code?: string | null;
          plate?: string | null;
          rejection_reason?: string | null;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          seats?: number | null;
          status?: Database["public"]["Enums"]["application_status"];
          submitted_at?: string | null;
          updated_at?: string;
          user_id?: string;
          year?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "driver_applications_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "driver_applications_reviewed_by_fkey";
            columns: ["reviewed_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "driver_applications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "driver_applications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: true;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      driver_documents: {
        Row: {
          application_id: string;
          created_at: string;
          id: string;
          kind: Database["public"]["Enums"]["document_kind"];
          storage_path: string;
        };
        ComputedFields: never;
        Insert: {
          application_id: string;
          created_at?: string;
          id?: string;
          kind: Database["public"]["Enums"]["document_kind"];
          storage_path: string;
        };
        Update: {
          application_id?: string;
          created_at?: string;
          id?: string;
          kind?: Database["public"]["Enums"]["document_kind"];
          storage_path?: string;
        };
        Relationships: [
          {
            foreignKeyName: "driver_documents_application_id_fkey";
            columns: ["application_id"];
            isOneToOne: false;
            referencedRelation: "driver_applications";
            referencedColumns: ["id"];
          },
        ];
      };
      driver_strikes: {
        Row: {
          created_at: string;
          driver_id: string;
          id: string;
          instance_id: string;
          tier: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          driver_id: string;
          id?: string;
          instance_id: string;
          tier: string;
        };
        Update: {
          created_at?: string;
          driver_id?: string;
          id?: string;
          instance_id?: string;
          tier?: string;
        };
        Relationships: [
          {
            foreignKeyName: "driver_strikes_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "driver_strikes_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "driver_strikes_instance_id_fkey";
            columns: ["instance_id"];
            isOneToOne: false;
            referencedRelation: "trip_instances";
            referencedColumns: ["id"];
          },
        ];
      };
      emergency_alerts: {
        Row: {
          booking_id: string | null;
          created_at: string;
          id: string;
          instance_id: string | null;
          lat: number | null;
          lng: number | null;
          note: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          status: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          booking_id?: string | null;
          created_at?: string;
          id?: string;
          instance_id?: string | null;
          lat?: number | null;
          lng?: number | null;
          note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          user_id: string;
        };
        Update: {
          booking_id?: string | null;
          created_at?: string;
          id?: string;
          instance_id?: string | null;
          lat?: number | null;
          lng?: number | null;
          note?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "emergency_alerts_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "emergency_alerts_instance_id_fkey";
            columns: ["instance_id"];
            isOneToOne: false;
            referencedRelation: "trip_instances";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "emergency_alerts_resolved_by_fkey";
            columns: ["resolved_by"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "emergency_alerts_resolved_by_fkey";
            columns: ["resolved_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "emergency_alerts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "emergency_alerts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      emergency_contacts: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          phone: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          phone: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          phone?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "emergency_contacts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "emergency_contacts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      emergency_sms_log: {
        Row: {
          id: string;
          sent_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          sent_at: string;
          user_id: string;
        };
        Update: {
          id?: string;
          sent_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "emergency_sms_log_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "emergency_sms_log_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      fake_outbox: {
        Row: {
          body: string;
          channel: string;
          created_at: string;
          id: number;
          to_email: string | null;
          to_phone: string | null;
          to_user: string | null;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          channel: string;
          created_at?: string;
          id?: number;
          to_email?: string | null;
          to_phone?: string | null;
          to_user?: string | null;
        };
        Update: {
          body?: string;
          channel?: string;
          created_at?: string;
          id?: number;
          to_email?: string | null;
          to_phone?: string | null;
          to_user?: string | null;
        };
        Relationships: [];
      };
      fake_payment_charges: {
        Row: {
          amount_kobo: number;
          created_at: string;
          reference: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          amount_kobo: number;
          created_at?: string;
          reference: string;
          status: string;
        };
        Update: {
          amount_kobo?: number;
          created_at?: string;
          reference?: string;
          status?: string;
        };
        Relationships: [];
      };
      fake_presets: {
        Row: {
          key: string;
          kind: string;
        };
        ComputedFields: never;
        Insert: {
          key: string;
          kind: string;
        };
        Update: {
          key?: string;
          kind?: string;
        };
        Relationships: [];
      };
      fake_refunds: {
        Row: {
          amount_kobo: number;
          created_at: string;
          reference: string;
          refund_ref: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          amount_kobo: number;
          created_at?: string;
          reference: string;
          refund_ref: string;
          status: string;
        };
        Update: {
          amount_kobo?: number;
          created_at?: string;
          reference?: string;
          refund_ref?: string;
          status?: string;
        };
        Relationships: [];
      };
      fake_transfers: {
        Row: {
          amount_kobo: number;
          created_at: string;
          status: string;
          transfer_ref: string;
        };
        ComputedFields: never;
        Insert: {
          amount_kobo: number;
          created_at?: string;
          status: string;
          transfer_ref: string;
        };
        Update: {
          amount_kobo?: number;
          created_at?: string;
          status?: string;
          transfer_ref?: string;
        };
        Relationships: [];
      };
      instance_locations: {
        Row: {
          accuracy_m: number | null;
          instance_id: string;
          lat: number;
          lng: number;
          recorded_at: string;
        };
        ComputedFields: never;
        Insert: {
          accuracy_m?: number | null;
          instance_id: string;
          lat: number;
          lng: number;
          recorded_at: string;
        };
        Update: {
          accuracy_m?: number | null;
          instance_id?: string;
          lat?: number;
          lng?: number;
          recorded_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "instance_locations_instance_id_fkey";
            columns: ["instance_id"];
            isOneToOne: true;
            referencedRelation: "trip_instances";
            referencedColumns: ["id"];
          },
        ];
      };
      instance_stop_arrivals: {
        Row: {
          arrived_at: string;
          instance_id: string;
          lat: number;
          lng: number;
          position: number;
        };
        ComputedFields: never;
        Insert: {
          arrived_at: string;
          instance_id: string;
          lat: number;
          lng: number;
          position: number;
        };
        Update: {
          arrived_at?: string;
          instance_id?: string;
          lat?: number;
          lng?: number;
          position?: number;
        };
        Relationships: [
          {
            foreignKeyName: "instance_stop_arrivals_instance_id_fkey";
            columns: ["instance_id"];
            isOneToOne: false;
            referencedRelation: "trip_instances";
            referencedColumns: ["id"];
          },
        ];
      };
      ledger_entries: {
        Row: {
          account: string;
          booking_id: string | null;
          company_id: string | null;
          company_payment_id: string | null;
          created_at: string;
          credit_kobo: number;
          debit_kobo: number;
          driver_id: string | null;
          id: string;
          payment_id: string | null;
          payout_id: string | null;
          txn_id: string;
        };
        ComputedFields: never;
        Insert: {
          account: string;
          booking_id?: string | null;
          company_id?: string | null;
          company_payment_id?: string | null;
          created_at?: string;
          credit_kobo?: number;
          debit_kobo?: number;
          driver_id?: string | null;
          id?: string;
          payment_id?: string | null;
          payout_id?: string | null;
          txn_id: string;
        };
        Update: {
          account?: string;
          booking_id?: string | null;
          company_id?: string | null;
          company_payment_id?: string | null;
          created_at?: string;
          credit_kobo?: number;
          debit_kobo?: number;
          driver_id?: string | null;
          id?: string;
          payment_id?: string | null;
          payout_id?: string | null;
          txn_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ledger_entries_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ledger_entries_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ledger_entries_company_payment_fk";
            columns: ["company_payment_id"];
            isOneToOne: false;
            referencedRelation: "company_payments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ledger_entries_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "ledger_entries_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ledger_entries_payment_id_fkey";
            columns: ["payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ledger_entries_payout_id_fkey";
            columns: ["payout_id"];
            isOneToOne: false;
            referencedRelation: "payouts";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          body: string;
          conversation_id: string;
          created_at: string;
          flag_reasons: string[];
          flagged: boolean;
          id: string;
          sender_id: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          conversation_id: string;
          created_at?: string;
          flag_reasons?: string[];
          flagged?: boolean;
          id?: string;
          sender_id: string;
        };
        Update: {
          body?: string;
          conversation_id?: string;
          created_at?: string;
          flag_reasons?: string[];
          flagged?: boolean;
          id?: string;
          sender_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "messages_sender_id_fkey";
            columns: ["sender_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "messages_sender_id_fkey";
            columns: ["sender_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          kind: string;
          read_at: string | null;
          title: string;
          url: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          created_at?: string;
          id?: string;
          kind: string;
          read_at?: string | null;
          title: string;
          url?: string | null;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          id?: string;
          kind?: string;
          read_at?: string | null;
          title?: string;
          url?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "notifications_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      payments: {
        Row: {
          amount_kobo: number;
          created_at: string;
          failure_reason: string | null;
          id: string;
          paid_at: string | null;
          passenger_id: string;
          provider: string;
          reference: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          amount_kobo: number;
          created_at?: string;
          failure_reason?: string | null;
          id?: string;
          paid_at?: string | null;
          passenger_id: string;
          provider: string;
          reference: string;
          status?: string;
        };
        Update: {
          amount_kobo?: number;
          created_at?: string;
          failure_reason?: string | null;
          id?: string;
          paid_at?: string | null;
          passenger_id?: string;
          provider?: string;
          reference?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payments_passenger_id_fkey";
            columns: ["passenger_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "payments_passenger_id_fkey";
            columns: ["passenger_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      payouts: {
        Row: {
          amount_kobo: number;
          attempted_at: string | null;
          attempts: number;
          bank_account_name: string | null;
          bank_account_number: string | null;
          bank_code: string | null;
          completed_at: string | null;
          created_at: string;
          driver_id: string;
          failure_reason: string | null;
          id: string;
          status: string;
          transfer_ref: string;
        };
        ComputedFields: never;
        Insert: {
          amount_kobo: number;
          attempted_at?: string | null;
          attempts?: number;
          bank_account_name?: string | null;
          bank_account_number?: string | null;
          bank_code?: string | null;
          completed_at?: string | null;
          created_at?: string;
          driver_id: string;
          failure_reason?: string | null;
          id?: string;
          status: string;
          transfer_ref: string;
        };
        Update: {
          amount_kobo?: number;
          attempted_at?: string | null;
          attempts?: number;
          bank_account_name?: string | null;
          bank_account_number?: string | null;
          bank_code?: string | null;
          completed_at?: string | null;
          created_at?: string;
          driver_id?: string;
          failure_reason?: string | null;
          id?: string;
          status?: string;
          transfer_ref?: string;
        };
        Relationships: [
          {
            foreignKeyName: "payouts_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "payouts_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      policy_settings: {
        Row: {
          auto_end_after_minutes: number;
          boarding_lock_minutes: number;
          boarding_max_wrong: number;
          driver_fee_hours: number;
          driver_late_cancel_fee_kobo: number;
          driver_no_show_after_minutes: number;
          driver_strike_hours: number;
          id: number;
          location_stale_seconds: number;
          low_rating_max: number;
          no_show_radius_m: number;
          no_show_wait_minutes: number;
          passenger_full_refund_hours: number;
          passenger_half_refund_hours: number;
          passenger_half_refund_pct: number;
          payout_min_kobo: number;
          problem_window_minutes: number;
          rating_window_days: number;
          release_after_minutes: number;
          request_expiry_minutes: number;
          start_window_minutes: number;
          strike_window_days: number;
          strikes_to_pause: number;
          unconfirmed_release_hours: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          auto_end_after_minutes: number;
          boarding_lock_minutes: number;
          boarding_max_wrong: number;
          driver_fee_hours: number;
          driver_late_cancel_fee_kobo: number;
          driver_no_show_after_minutes: number;
          driver_strike_hours: number;
          id?: number;
          location_stale_seconds: number;
          low_rating_max: number;
          no_show_radius_m: number;
          no_show_wait_minutes: number;
          passenger_full_refund_hours: number;
          passenger_half_refund_hours: number;
          passenger_half_refund_pct: number;
          payout_min_kobo: number;
          problem_window_minutes: number;
          rating_window_days: number;
          release_after_minutes: number;
          request_expiry_minutes: number;
          start_window_minutes: number;
          strike_window_days: number;
          strikes_to_pause: number;
          unconfirmed_release_hours: number;
          updated_at?: string;
        };
        Update: {
          auto_end_after_minutes?: number;
          boarding_lock_minutes?: number;
          boarding_max_wrong?: number;
          driver_fee_hours?: number;
          driver_late_cancel_fee_kobo?: number;
          driver_no_show_after_minutes?: number;
          driver_strike_hours?: number;
          id?: number;
          location_stale_seconds?: number;
          low_rating_max?: number;
          no_show_radius_m?: number;
          no_show_wait_minutes?: number;
          passenger_full_refund_hours?: number;
          passenger_half_refund_hours?: number;
          passenger_half_refund_pct?: number;
          payout_min_kobo?: number;
          problem_window_minutes?: number;
          rating_window_days?: number;
          release_after_minutes?: number;
          request_expiry_minutes?: number;
          start_window_minutes?: number;
          strike_window_days?: number;
          strikes_to_pause?: number;
          unconfirmed_release_hours?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      pricing_settings: {
        Row: {
          band_max_pct: number;
          band_min_pct: number;
          booking_fee_kobo: number;
          bus_fare_per_km_kobo: number;
          hold_minutes: number;
          id: number;
          min_seat_price_kobo: number;
          rate_per_km_kobo: number;
          rounding_kobo: number;
          search_radius_m: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          band_max_pct: number;
          band_min_pct: number;
          booking_fee_kobo: number;
          bus_fare_per_km_kobo?: number;
          hold_minutes: number;
          id?: number;
          min_seat_price_kobo: number;
          rate_per_km_kobo: number;
          rounding_kobo: number;
          search_radius_m: number;
          updated_at?: string;
        };
        Update: {
          band_max_pct?: number;
          band_min_pct?: number;
          booking_fee_kobo?: number;
          bus_fare_per_km_kobo?: number;
          hold_minutes?: number;
          id?: number;
          min_seat_price_kobo?: number;
          rate_per_km_kobo?: number;
          rounding_kobo?: number;
          search_radius_m?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          consent_at: string | null;
          consent_version: string | null;
          created_at: string;
          date_of_birth: string | null;
          first_name: string | null;
          gender: Database["public"]["Enums"]["gender"] | null;
          id: string;
          is_admin: boolean;
          last_name: string | null;
          nin_hash: string | null;
          nin_last4: string | null;
          phone: string;
          photo_path: string | null;
          status: Database["public"]["Enums"]["account_status"];
          verification_status: Database["public"]["Enums"]["verification_status"];
          verified_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          consent_at?: string | null;
          consent_version?: string | null;
          created_at?: string;
          date_of_birth?: string | null;
          first_name?: string | null;
          gender?: Database["public"]["Enums"]["gender"] | null;
          id: string;
          is_admin?: boolean;
          last_name?: string | null;
          nin_hash?: string | null;
          nin_last4?: string | null;
          phone: string;
          photo_path?: string | null;
          status?: Database["public"]["Enums"]["account_status"];
          verification_status?: Database["public"]["Enums"]["verification_status"];
          verified_at?: string | null;
        };
        Update: {
          consent_at?: string | null;
          consent_version?: string | null;
          created_at?: string;
          date_of_birth?: string | null;
          first_name?: string | null;
          gender?: Database["public"]["Enums"]["gender"] | null;
          id?: string;
          is_admin?: boolean;
          last_name?: string | null;
          nin_hash?: string | null;
          nin_last4?: string | null;
          phone?: string;
          photo_path?: string | null;
          status?: Database["public"]["Enums"]["account_status"];
          verification_status?: Database["public"]["Enums"]["verification_status"];
          verified_at?: string | null;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          id: string;
          p256dh: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          p256dh: string;
          user_id: string;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          p256dh?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "push_subscriptions_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      ratings: {
        Row: {
          booking_id: string;
          comment: string | null;
          created_at: string;
          id: string;
          ratee_id: string;
          rater_id: string;
          reviewed_at: string | null;
          stars: number;
          tags: string[];
        };
        ComputedFields: never;
        Insert: {
          booking_id: string;
          comment?: string | null;
          created_at?: string;
          id?: string;
          ratee_id: string;
          rater_id: string;
          reviewed_at?: string | null;
          stars: number;
          tags?: string[];
        };
        Update: {
          booking_id?: string;
          comment?: string | null;
          created_at?: string;
          id?: string;
          ratee_id?: string;
          rater_id?: string;
          reviewed_at?: string | null;
          stars?: number;
          tags?: string[];
        };
        Relationships: [
          {
            foreignKeyName: "ratings_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ratings_ratee_id_fkey";
            columns: ["ratee_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "ratings_ratee_id_fkey";
            columns: ["ratee_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ratings_rater_id_fkey";
            columns: ["rater_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "ratings_rater_id_fkey";
            columns: ["rater_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      refunds: {
        Row: {
          amount_kobo: number;
          attempted_at: string | null;
          attempts: number;
          created_at: string;
          id: string;
          payment_id: string;
          provider_ref: string | null;
          refund_ref: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          amount_kobo: number;
          attempted_at?: string | null;
          attempts?: number;
          created_at?: string;
          id?: string;
          payment_id: string;
          provider_ref?: string | null;
          refund_ref: string;
          status: string;
        };
        Update: {
          amount_kobo?: number;
          attempted_at?: string | null;
          attempts?: number;
          created_at?: string;
          id?: string;
          payment_id?: string;
          provider_ref?: string | null;
          refund_ref?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "refunds_payment_id_fkey";
            columns: ["payment_id"];
            isOneToOne: false;
            referencedRelation: "payments";
            referencedColumns: ["id"];
          },
        ];
      };
      reports: {
        Row: {
          booking_id: string | null;
          conversation_id: string | null;
          created_at: string;
          details: string | null;
          id: string;
          is_dispute: boolean;
          reason: string;
          reported_user_id: string;
          reporter_id: string;
          resolution: string | null;
          resolved_at: string | null;
          resolved_by: string | null;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          booking_id?: string | null;
          conversation_id?: string | null;
          created_at?: string;
          details?: string | null;
          id?: string;
          is_dispute?: boolean;
          reason: string;
          reported_user_id: string;
          reporter_id: string;
          resolution?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
        };
        Update: {
          booking_id?: string | null;
          conversation_id?: string | null;
          created_at?: string;
          details?: string | null;
          id?: string;
          is_dispute?: boolean;
          reason?: string;
          reported_user_id?: string;
          reporter_id?: string;
          resolution?: string | null;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reports_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: false;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reports_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reports_reported_user_id_fkey";
            columns: ["reported_user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "reports_reported_user_id_fkey";
            columns: ["reported_user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reports_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "reports_reporter_id_fkey";
            columns: ["reporter_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reports_resolved_by_fkey";
            columns: ["resolved_by"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "reports_resolved_by_fkey";
            columns: ["resolved_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      search_events: {
        Row: {
          company_only: boolean;
          from_area: string;
          id: number;
          outcome: string;
          searched_at: string;
          to_area: string;
          wanted_hour: number | null;
        };
        ComputedFields: never;
        Insert: {
          company_only?: boolean;
          from_area: string;
          id?: never;
          outcome: string;
          searched_at: string;
          to_area: string;
          wanted_hour?: number | null;
        };
        Update: {
          company_only?: boolean;
          from_area?: string;
          id?: never;
          outcome?: string;
          searched_at?: string;
          to_area?: string;
          wanted_hour?: number | null;
        };
        Relationships: [];
      };
      share_links: {
        Row: {
          booking_id: string;
          created_at: string;
          token: string;
        };
        ComputedFields: never;
        Insert: {
          booking_id: string;
          created_at?: string;
          token: string;
        };
        Update: {
          booking_id?: string;
          created_at?: string;
          token?: string;
        };
        Relationships: [
          {
            foreignKeyName: "share_links_booking_id_fkey";
            columns: ["booking_id"];
            isOneToOne: true;
            referencedRelation: "bookings";
            referencedColumns: ["id"];
          },
        ];
      };
      trip_instances: {
        Row: {
          cancel_reason: string | null;
          cancelled_at: string | null;
          departure_at: string;
          ended_at: string | null;
          id: string;
          reminded_15_at: string | null;
          reminded_60_at: string | null;
          seats_offered: number;
          started_at: string | null;
          status: string;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          departure_at: string;
          ended_at?: string | null;
          id?: string;
          reminded_15_at?: string | null;
          reminded_60_at?: string | null;
          seats_offered: number;
          started_at?: string | null;
          status?: string;
          trip_id: string;
        };
        Update: {
          cancel_reason?: string | null;
          cancelled_at?: string | null;
          departure_at?: string;
          ended_at?: string | null;
          id?: string;
          reminded_15_at?: string | null;
          reminded_60_at?: string | null;
          seats_offered?: number;
          started_at?: string | null;
          status?: string;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "trip_instances_trip_id_fkey";
            columns: ["trip_id"];
            isOneToOne: false;
            referencedRelation: "trips";
            referencedColumns: ["id"];
          },
        ];
      };
      trip_stops: {
        Row: {
          km_from_start_m: number;
          location: unknown;
          minutes_from_start: number;
          name: string;
          place_id: string;
          position: number;
          trip_id: string;
        };
        ComputedFields: never;
        Insert: {
          km_from_start_m: number;
          location: unknown;
          minutes_from_start: number;
          name: string;
          place_id: string;
          position: number;
          trip_id: string;
        };
        Update: {
          km_from_start_m?: number;
          location?: unknown;
          minutes_from_start?: number;
          name?: string;
          place_id?: string;
          position?: number;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "trip_stops_trip_id_fkey";
            columns: ["trip_id"];
            isOneToOne: false;
            referencedRelation: "trips";
            referencedColumns: ["id"];
          },
        ];
      };
      trips: {
        Row: {
          booking_mode: string;
          company_id: string | null;
          created_at: string;
          days_of_week: number[] | null;
          departure_time: string;
          driver_id: string;
          end_date: string | null;
          has_ac: boolean;
          id: string;
          kind: string;
          no_smoking: boolean;
          one_off_date: string | null;
          quiet_ride: boolean;
          rate_per_km_kobo: number;
          seats_offered: number;
          start_date: string | null;
          status: string;
          visibility: string;
          women_only: boolean;
        };
        ComputedFields: never;
        Insert: {
          booking_mode?: string;
          company_id?: string | null;
          created_at?: string;
          days_of_week?: number[] | null;
          departure_time: string;
          driver_id: string;
          end_date?: string | null;
          has_ac?: boolean;
          id?: string;
          kind: string;
          no_smoking?: boolean;
          one_off_date?: string | null;
          quiet_ride?: boolean;
          rate_per_km_kobo: number;
          seats_offered: number;
          start_date?: string | null;
          status?: string;
          visibility?: string;
          women_only?: boolean;
        };
        Update: {
          booking_mode?: string;
          company_id?: string | null;
          created_at?: string;
          days_of_week?: number[] | null;
          departure_time?: string;
          driver_id?: string;
          end_date?: string | null;
          has_ac?: boolean;
          id?: string;
          kind?: string;
          no_smoking?: boolean;
          one_off_date?: string | null;
          quiet_ride?: boolean;
          rate_per_km_kobo?: number;
          seats_offered?: number;
          start_date?: string | null;
          status?: string;
          visibility?: string;
          women_only?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "trips_company_id_fkey";
            columns: ["company_id"];
            isOneToOne: false;
            referencedRelation: "companies";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "trips_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "trips_driver_id_fkey";
            columns: ["driver_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      verification_attempts: {
        Row: {
          created_at: string;
          id: string;
          kind: Database["public"]["Enums"]["attempt_kind"];
          provider: string;
          reason: string | null;
          result: Database["public"]["Enums"]["attempt_result"];
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          kind: Database["public"]["Enums"]["attempt_kind"];
          provider: string;
          reason?: string | null;
          result: Database["public"]["Enums"]["attempt_result"];
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: Database["public"]["Enums"]["attempt_kind"];
          provider?: string;
          reason?: string | null;
          result?: Database["public"]["Enums"]["attempt_result"];
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "verification_attempts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profile_stats";
            referencedColumns: ["user_id"];
          },
          {
            foreignKeyName: "verification_attempts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      profile_stats: {
        Row: {
          rating_avg: number | null;
          rating_count: number | null;
          trips_count: number | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          rating_avg?: never;
          rating_count?: never;
          trips_count?: never;
          user_id?: string | null;
        };
        Update: {
          rating_avg?: never;
          rating_count?: never;
          trips_count?: never;
          user_id?: string | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      _admin_company: { Args: { p_user: string }; Returns: string };
      _assert_can_join: { Args: { p_user: string }; Returns: undefined };
      _assign_boarding_code: { Args: { p_booking: string }; Returns: string };
      _cancel_instance: {
        Args: {
          p_instance: string;
          p_now: string;
          p_penalties: boolean;
          p_reason: string;
        };
        Returns: Json;
      };
      _cancel_paused_driver_instances: {
        Args: { p_driver: string; p_now: string };
        Returns: Json;
      };
      _company_balance: {
        Args: { p_account: string; p_company: string };
        Returns: number;
      };
      _end_instance: {
        Args: { p_instance: string; p_now: string };
        Returns: Json;
      };
      _grant_seat: {
        Args: { p_booking: string; p_now: string };
        Returns: string;
      };
      _grantable: {
        Args: { p_booking: string; p_now: string };
        Returns: boolean;
      };
      _i_am_company_trip_viewer: { Args: { p_trip: string }; Returns: boolean };
      _is_active_admin: { Args: { p_user: string }; Returns: boolean };
      _is_company_member: {
        Args: { p_company: string; p_user: string };
        Returns: boolean;
      };
      _join_company: {
        Args: {
          p_company: string;
          p_now: string;
          p_user: string;
          p_via: string;
        };
        Returns: undefined;
      };
      _my_admin_company_ids: {
        Args: Record<PropertyKey, never>;
        Returns: string[];
      };
      _my_company_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      _new_invite_code: { Args: Record<PropertyKey, never>; Returns: string };
      _pick_boarding_code: {
        Args: { p_forced?: string[]; p_instance: string };
        Returns: string;
      };
      _post_company_payment: {
        Args: {
          p_amount: number;
          p_payment: Omit<
            Database["public"]["Tables"]["company_payments"]["Row"],
            Database["public"]["Tables"]["company_payments"]["ComputedFields"]
          >;
        };
        Returns: undefined;
      };
      _refund_booking: {
        Args: {
          p_booking: string;
          p_dp: number;
          p_driver: string;
          p_fee: number;
        };
        Returns: number;
      };
      _subsidy_charged: {
        Args: { p_hold_expires_at: string; p_now: string; p_status: string };
        Returns: boolean;
      };
      _subsidy_committed: {
        Args: {
          p_b: Omit<
            Database["public"]["Tables"]["bookings"]["Row"],
            Database["public"]["Tables"]["bookings"]["ComputedFields"]
          >;
          p_now: string;
        };
        Returns: number;
      };
      _subsidy_max: {
        Args: {
          p_dropoff_place: string;
          p_isodow: number;
          p_pickup_place: string;
          p_rule: Omit<
            Database["public"]["Tables"]["company_subsidy_rules"]["Row"],
            Database["public"]["Tables"]["company_subsidy_rules"]["ComputedFields"]
          >;
          p_seat: number;
        };
        Returns: number;
      };
      _subsidy_share: {
        Args: {
          p_cancel_tier: string;
          p_kept: number;
          p_seat: number;
          p_status: string;
          p_subsidy: number;
        };
        Returns: number;
      };
      _subsidy_still_fits: {
        Args: { p_booking: string; p_now: string };
        Returns: boolean;
      };
      accept_invite: {
        Args: { p_now: string; p_token_hash: string; p_user: string };
        Returns: string;
      };
      admin_create_company: {
        Args: {
          p_admin: string;
          p_billing_mode: string;
          p_domains: string[];
          p_fee: number;
          p_name: string;
          p_now: string;
        };
        Returns: string;
      };
      admin_mark_invoice_paid: {
        Args: {
          p_admin: string;
          p_invoice: string;
          p_note: string;
          p_now: string;
        };
        Returns: undefined;
      };
      admin_set_company_admin: {
        Args: {
          p_admin: string;
          p_company: string;
          p_now: string;
          p_user: string;
        };
        Returns: undefined;
      };
      admin_set_subsidy_rule: {
        Args: {
          p_admin: string;
          p_company: string;
          p_now: string;
          p_rule: Json;
        };
        Returns: undefined;
      };
      admin_update_settings: {
        Args: {
          p_admin: string;
          p_now: string;
          p_table: string;
          p_values: Json;
        };
        Returns: undefined;
      };
      anonymise_user: {
        Args: { p_now: string; p_user: string };
        Returns: undefined;
      };
      answer_unconfirmed: {
        Args: {
          p_booking: string;
          p_now: string;
          p_passenger: string;
          p_rode: boolean;
        };
        Returns: undefined;
      };
      arrive_at_stop: {
        Args: {
          p_driver: string;
          p_instance: string;
          p_lat: number;
          p_lng: number;
          p_now: string;
          p_position: number;
        };
        Returns: undefined;
      };
      auto_end_instances: { Args: { p_now: string }; Returns: Json };
      board_with_code: {
        Args: {
          p_code: string;
          p_driver: string;
          p_instance: string;
          p_now: string;
        };
        Returns: Json;
      };
      bounced_payout_drivers: {
        Args: { p_now: string };
        Returns: {
          amount_kobo: number;
          driver_id: string;
          payout_id: string;
          reversals: number;
          reversed_at: string;
          transfer_ref: string;
        }[];
      };
      can_send_emergency_sms: {
        Args: { p_now: string; p_user: string };
        Returns: boolean;
      };
      can_view_trip: {
        Args: { p_trip: string; p_user: string };
        Returns: boolean;
      };
      cancel_booking_passenger: {
        Args: { p_booking: string; p_now: string; p_passenger: string };
        Returns: Json;
      };
      cancel_instance_driver: {
        Args: { p_driver: string; p_instance: string; p_now: string };
        Returns: Json;
      };
      cancel_no_show_instances: { Args: { p_now: string }; Returns: Json };
      chat_flagged_senders: {
        Args: { p_from: string; p_min: number; p_to: string };
        Returns: {
          flagged_count: number;
          last_at: string;
          sender_id: string;
        }[];
      };
      chat_last_messages: {
        Args: { p_conversation_ids: string[] };
        Returns: {
          body: string;
          conversation_id: string;
          created_at: string;
        }[];
      };
      claim_booking_reminders: {
        Args: { p_kind: number; p_now: string };
        Returns: {
          r_booking: string;
          r_code: string;
          r_driver: string;
          r_instance: string;
          r_passenger: string;
          r_pickup_at: string;
          r_pickup_name: string;
        }[];
      };
      claim_driver_reminders: {
        Args: { p_kind: number; p_now: string };
        Returns: {
          r_departure_at: string;
          r_driver: string;
          r_first_stop: string;
          r_instance: string;
          r_passengers: number;
        }[];
      };
      claim_low_balance_warnings: {
        Args: { p_now: string };
        Returns: {
          available_kobo: number;
          company_id: string;
        }[];
      };
      claim_stale_payouts: {
        Args: { p_now: string; p_stale_minutes: number };
        Returns: {
          amount_kobo: number;
          bank_account_name: string;
          bank_account_number: string;
          bank_code: string;
          driver_id: string;
          payout_id: string;
          transfer_ref: string;
        }[];
      };
      claim_stale_refunds: {
        Args: { p_now: string; p_stale_minutes: number };
        Returns: {
          amount_kobo: number;
          claimed_at: string;
          payment_id: string;
          refund_ref: string;
        }[];
      };
      clear_payout_bounce: {
        Args: { p_driver: string; p_now: string };
        Returns: undefined;
      };
      company_month_summary: {
        Args: { p_company: string; p_month: string; p_now: string };
        Returns: {
          rides: number;
          subsidy_kobo: number;
        }[];
      };
      company_open_invoices_due: {
        Args: { p_company: string };
        Returns: number;
      };
      company_prepaid_available: {
        Args: { p_company: string };
        Returns: number;
      };
      company_prepaid_available_at: {
        Args: { p_company: string; p_now: string };
        Returns: number;
      };
      company_rides_report: {
        Args: { p_company: string; p_month: string; p_now: string };
        Returns: {
          booking_id: string;
          company_paid_kobo: number;
          departure_at: string;
          is_ride: boolean;
          passenger_id: string;
          route: string;
          seat_kobo: number;
          staff_name: string;
          staff_paid_kobo: number;
          status: string;
        }[];
      };
      company_subsidy_used: {
        Args: { p_company: string; p_month: string; p_user: string };
        Returns: number;
      };
      company_subsidy_used_at: {
        Args: {
          p_company: string;
          p_month: string;
          p_now: string;
          p_user: string;
        };
        Returns: number;
      };
      company_usage_by_staff: {
        Args: { p_company: string; p_month: string; p_now: string };
        Returns: {
          cap_kobo: number;
          rides: number;
          staff_id: string;
          staff_name: string;
          subsidy_kobo: number;
        }[];
      };
      complete_unconfirmed: { Args: { p_now: string }; Returns: number };
      confirm_company_payment: {
        Args: { p_now: string; p_paid: number; p_reference: string };
        Returns: string;
      };
      confirm_free_booking: {
        Args: { p_now: string; p_payment: string };
        Returns: string;
      };
      confirm_payment: {
        Args: {
          p_now: string;
          p_paid_amount_kobo: number;
          p_reference: string;
        };
        Returns: string;
      };
      create_booking_hold: {
        Args: {
          p_hold_minutes: number;
          p_items: Json;
          p_now: string;
          p_passenger: string;
          p_provider: string;
          p_reference: string;
        };
        Returns: string;
      };
      create_invite: {
        Args: {
          p_admin: string;
          p_email: string;
          p_now: string;
          p_token_hash: string;
        };
        Returns: undefined;
      };
      decide_request: {
        Args: {
          p_approve: boolean;
          p_driver: string;
          p_now: string;
          p_payment: string;
        };
        Returns: number;
      };
      driver_available_balance: { Args: { p_driver: string }; Returns: number };
      driver_earnings_totals: {
        Args: { p_driver: string };
        Returns: {
          available_kobo: number;
          paid_kobo: number;
          pending_kobo: number;
        }[];
      };
      driver_is_active: { Args: { p_driver: string }; Returns: boolean };
      drop_off: {
        Args: { p_booking: string; p_driver: string; p_now: string };
        Returns: Json;
      };
      due_payouts: {
        Args: { p_now: string };
        Returns: {
          balance_kobo: number;
          driver_id: string;
        }[];
      };
      due_refunds: { Args: { p_now: string }; Returns: string[] };
      due_releases: { Args: { p_now: string }; Returns: string[] };
      end_instance: {
        Args: { p_driver: string; p_instance: string; p_now: string };
        Returns: Json;
      };
      expire_requests: { Args: { p_now: string }; Returns: number };
      fail_payout_attempt: {
        Args: { p_now: string; p_payout: string };
        Returns: string;
      };
      fail_refund_attempt: { Args: { p_refund_ref: string }; Returns: string };
      finish_email_join: {
        Args: { p_code_hash: string; p_now: string; p_user: string };
        Returns: string;
      };
      finish_payout: {
        Args: {
          p_now: string;
          p_ok: boolean;
          p_payout: string;
          p_reason: string;
        };
        Returns: undefined;
      };
      instance_detail: {
        Args: {
          p_dropoff_position: number;
          p_instance: string;
          p_now: string;
          p_pickup_position: number;
          p_viewer: string;
          p_viewer_is_verified_female: boolean;
        };
        Returns: {
          company_name: string;
          departure_at: string;
          driver_id: string;
          dropoff_name: string;
          dropoff_position: number;
          has_ac: boolean;
          instance_id: string;
          no_smoking: boolean;
          pickup_at: string;
          pickup_name: string;
          pickup_position: number;
          quiet_ride: boolean;
          rate_per_km_kobo: number;
          rating_avg: number;
          seats_left: number;
          segment_m: number;
          trip_id: string;
          trips_count: number;
          visibility: string;
          women_only: boolean;
        }[];
      };
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean };
      is_verified_woman: { Args: Record<PropertyKey, never>; Returns: boolean };
      issue_invoice: {
        Args: { p_company: string; p_month: string; p_now: string };
        Returns: string;
      };
      join_with_code: {
        Args: { p_code: string; p_now: string; p_user: string };
        Returns: string;
      };
      leave_company: {
        Args: { p_now: string; p_user: string };
        Returns: undefined;
      };
      ledger_totals: {
        Args: Record<PropertyKey, never>;
        Returns: {
          account: string;
          credit_kobo: number;
          debit_kobo: number;
        }[];
      };
      mark_company_payment_failed: {
        Args: { p_reference: string };
        Returns: undefined;
      };
      mark_no_show: {
        Args: { p_booking: string; p_driver: string; p_now: string };
        Returns: undefined;
      };
      mark_payment_failed: {
        Args: { p_reference: string };
        Returns: undefined;
      };
      payout_bounce_blocked: {
        Args: { p_driver: string; p_now: string };
        Returns: boolean;
      };
      payout_bounce_count: {
        Args: { p_driver: string; p_now: string };
        Returns: number;
      };
      post_trip: { Args: { payload: Json }; Returns: string };
      purge_search_events: { Args: { p_now: string }; Returns: number };
      rate_booking: {
        Args: {
          p_booking: string;
          p_comment: string;
          p_now: string;
          p_rater: string;
          p_stars: number;
          p_tags: string[];
        };
        Returns: string;
      };
      record_location: {
        Args: {
          p_accuracy: number;
          p_driver: string;
          p_instance: string;
          p_lat: number;
          p_lng: number;
          p_min_seconds: number;
          p_now: string;
        };
        Returns: string;
      };
      record_refund: {
        Args: { p_ok: boolean; p_provider_ref: string; p_refund_ref: string };
        Returns: undefined;
      };
      refund_balance: { Args: { p_payment: string }; Returns: number };
      refund_claimable: { Args: { p_payment: string }; Returns: number };
      refunds_owed: {
        Args: Record<PropertyKey, never>;
        Returns: {
          owed_kobo: number;
          payment_id: string;
        }[];
      };
      refunds_owed_summary: {
        Args: Record<PropertyKey, never>;
        Returns: {
          payments_owed: number;
          total_kobo: number;
        }[];
      };
      release_booking: {
        Args: { p_booking: string; p_now: string };
        Returns: number;
      };
      release_payout_attempt: {
        Args: { p_payout: string };
        Returns: undefined;
      };
      release_refund_attempt: {
        Args: { p_refund_ref: string };
        Returns: undefined;
      };
      remove_member: {
        Args: { p_admin: string; p_now: string; p_user: string };
        Returns: undefined;
      };
      report_problem: {
        Args: {
          p_booking: string;
          p_details: string;
          p_now: string;
          p_passenger: string;
        };
        Returns: string;
      };
      resolve_dispute: {
        Args: {
          p_admin: string;
          p_booking: string;
          p_now: string;
          p_outcome: string;
        };
        Returns: undefined;
      };
      retry_failed_final_payout: { Args: { p_payout: string }; Returns: boolean };
      retry_failed_final_refund: { Args: { p_refund: string }; Returns: boolean };
      reverse_payout: {
        Args: { p_now: string; p_payout: string; p_reason: string };
        Returns: string;
      };
      reverse_refund: {
        Args: { p_provider_ref: string; p_refund_ref: string };
        Returns: boolean;
      };
      route_supply: {
        Args: { p_from: string; p_to: string };
        Returns: {
          departure_at: string;
          first_lat: number;
          first_lng: number;
          instance_id: string;
          last_lat: number;
          last_lng: number;
          seats_booked: number;
          seats_offered: number;
        }[];
      };
      search_trips: {
        Args: {
          p_company_only?: boolean;
          p_from_lat: number;
          p_from_lng: number;
          p_now: string;
          p_radius_m: number;
          p_to_lat: number;
          p_to_lng: number;
          p_viewer: string;
          p_viewer_is_verified_female: boolean;
          p_window_end: string;
          p_window_start: string;
          p_women_drivers_only: boolean;
        };
        Returns: {
          company_name: string;
          departure_at: string;
          driver_id: string;
          dropoff_name: string;
          dropoff_position: number;
          has_ac: boolean;
          instance_id: string;
          no_smoking: boolean;
          pickup_at: string;
          pickup_name: string;
          pickup_position: number;
          quiet_ride: boolean;
          rate_per_km_kobo: number;
          rating_avg: number;
          seats_left: number;
          segment_m: number;
          trip_id: string;
          trips_count: number;
          visibility: string;
          women_only: boolean;
        }[];
      };
      set_paystack_recipient: {
        Args: {
          p_account_number: string;
          p_bank_code: string;
          p_recipient_code: string;
        };
        Returns: undefined;
      };
      set_user_status: {
        Args: {
          p_action: string;
          p_admin: string;
          p_note: string;
          p_now: string;
          p_user: string;
        };
        Returns: Json;
      };
      start_company_payment: {
        Args: {
          p_admin: string;
          p_amount: number;
          p_invoice: string;
          p_kind: string;
          p_now: string;
          p_provider?: string;
          p_reference: string;
        };
        Returns: string;
      };
      start_email_join: {
        Args: {
          p_code_hash: string;
          p_email: string;
          p_now: string;
          p_user: string;
        };
        Returns: string;
      };
      start_instance: {
        Args: { p_driver: string; p_instance: string; p_now: string };
        Returns: undefined;
      };
      start_payout: {
        Args: {
          p_amount: number;
          p_driver: string;
          p_now: string;
          p_ref: string;
        };
        Returns: string;
      };
      start_refund: {
        Args: { p_now: string; p_payment: string; p_refund_ref: string };
        Returns: number;
      };
      stop_user_trips: {
        Args: { p_now: string; p_user: string };
        Returns: number;
      };
      subsidy_shares: {
        Args: { p_bookings: string[] };
        Returns: {
          booking_id: string;
          share_kobo: number;
        }[];
      };
      trip_stops_xy: {
        Args: { p_trip: string };
        Returns: {
          lat: number;
          lng: number;
          minutes_from_start: number;
          stop_name: string;
          stop_position: number;
        }[];
      };
    };
    Enums: {
      account_status: "active" | "paused" | "removed";
      application_status: "draft" | "submitted" | "approved" | "rejected";
      attempt_kind: "nin_selfie" | "drivers_licence" | "bank_account";
      attempt_result: "passed" | "failed" | "error";
      document_kind:
        | "vehicle_front"
        | "vehicle_back"
        | "vehicle_interior"
        | "vehicle_papers"
        | "insurance";
      gender: "male" | "female";
      verification_status: "unverified" | "verified" | "failed";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      account_status: ["active", "paused", "removed"],
      application_status: ["draft", "submitted", "approved", "rejected"],
      attempt_kind: ["nin_selfie", "drivers_licence", "bank_account"],
      attempt_result: ["passed", "failed", "error"],
      document_kind: [
        "vehicle_front",
        "vehicle_back",
        "vehicle_interior",
        "vehicle_papers",
        "insurance",
      ],
      gender: ["male", "female"],
      verification_status: ["unverified", "verified", "failed"],
    },
  },
} as const;
