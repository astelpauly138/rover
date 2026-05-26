/**
 * Supabase database types — mirrors `supabase/schema.sql`.
 * Regenerate with `npx supabase gen types typescript` once CLI is set up,
 * or update by hand when the schema changes.
 */

export type Plan = 'free' | 'premium';
export type Role = 'user' | 'admin';
export type Lifecycle = 'active' | 'end-of-life' | 'discontinued' | 'unknown';

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Database {
  public: {
    Views: Record<string, never>;
    Functions: {
      increment_chat_usage: {
        Args: {
          p_user_id: string;
          p_prompt_tokens: number;
          p_completion_tokens: number;
        };
        Returns: void;
      };
      is_admin_email: {
        Args: { email: string };
        Returns: boolean;
      };
      get_homepage_stats: {
        Args: Record<string, never>;
        Returns: { product_count: number; vendor_count: number; category_count: number };
      };
      get_manufacturers_with_counts: {
        Args: Record<string, never>;
        Returns: {
          id: string;
          name: string;
          product_count: number;
          top_categories: string[];
        }[];
      };
      get_categories_with_counts: {
        Args: Record<string, never>;
        Returns: { id: string; name: string; product_count: number }[];
      };
      get_categories_by_manufacturer: {
        Args: { p_manufacturer_id: string };
        Returns: {
          id: string;
          name: string;
          description: string | null;
          product_count: number;
        }[];
      };
      get_chat_sessions: {
        Args: { p_user_id: string };
        Returns: { session_id: string; title: string | null; last_at: string }[];
        // session_id is `text` in chat_messages, not uuid
      };
      get_catalog_overview: {
        Args: Record<string, never>;
        Returns: {
          product_count: number;
          manufacturers: { id: string; name: string }[];
          categories: { id: string; name: string }[];
        };
      };
      search_products_trgm: {
        Args: { p_query: string; p_limit?: number };
        Returns: {
          id: string;
          manufacturer_part_number: string;
          name: string;
          manufacturer_id: string;
          category_id: string;
          description: string | null;
          lifecycle: Lifecycle;
          price: number | null;
          currency: 'USD' | 'EUR' | 'AED' | null;
          in_stock: boolean;
          similarity: number;
        }[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
    Tables: {
      manufacturers: {
        Row: {
          id: string;
          slug: string;
          name: string;
          country: string | null;
          website: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          country?: string | null;
          website?: string | null;
        };
        Update: Partial<Database['public']['Tables']['manufacturers']['Insert']>;
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          slug: string;
          name: string;
          description: string | null;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          description?: string | null;
          sort_order?: number;
        };
        Update: Partial<Database['public']['Tables']['categories']['Insert']>;
        Relationships: [];
      };
      products: {
        Row: {
          id: string;
          manufacturer_id: string;
          category_id: string;
          manufacturer_part_number: string;
          name: string;
          description: string | null;
          series: string | null;
          family: string | null;
          specifications: Record<string, string> | null;
          lifecycle: Lifecycle;
          price: number | null;
          currency: 'USD' | 'EUR' | 'AED' | null;
          in_stock: boolean;
          source: string | null;
          source_url: string | null;
          image_url: string | null;
          datasheet_url: string | null;
          scraped_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          manufacturer_id: string;
          category_id: string;
          manufacturer_part_number: string;
          name: string;
          description?: string | null;
          series?: string | null;
          family?: string | null;
          specifications?: Record<string, string> | null;
          lifecycle?: Lifecycle;
          price?: number | null;
          currency?: 'USD' | 'EUR' | 'AED' | null;
          in_stock?: boolean;
          source?: string | null;
          source_url?: string | null;
          image_url?: string | null;
          datasheet_url?: string | null;
          scraped_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['products']['Insert']>;
        Relationships: [];
      };
      // news: removed — frontend now reads via the backend's /api/news route.
      profiles: {
        Row: {
          id: string;
          full_name: string;
          company: string | null;
          phone: string | null;
          role: Role;
          plan: Plan;
          plan_started: string | null;
          plan_expires_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          full_name: string;
          company?: string | null;
          phone?: string | null;
          role?: Role;
          plan?: Plan;
          plan_started?: string | null;
          plan_expires_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['profiles']['Insert']>;
        Relationships: [];
      };
      chat_usage: {
        Row: {
          user_id: string;
          date: string;
          prompt_tokens: number;
          completion_tokens: number;
          message_count: number;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          date?: string;
          prompt_tokens?: number;
          completion_tokens?: number;
          message_count?: number;
        };
        Update: Partial<Database['public']['Tables']['chat_usage']['Insert']>;
        Relationships: [];
      };
      chat_messages: {
        Row: {
          id: number;
          user_id: string;
          session_id: string;
          role: 'user' | 'assistant';
          content: string;
          title: string | null;
          created_at: string;
        };
        Insert: {
          id?: number;
          user_id: string;
          session_id: string;
          role: 'user' | 'assistant';
          content: string;
          title?: string | null;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['chat_messages']['Insert']>;
        Relationships: [];
      };
      bom_items: {
        Row: {
          id: string;
          user_id: string;
          original_part_number: string;
          original_name: string;
          manufacturer: string | null;
          quantity: number;
          lifecycle: Lifecycle;
          recommended_part_number: string | null;
          recommended_name: string | null;
          recommended_product_id: string | null;
          old_physical: Json | null;
          new_physical: Json | null;
          old_wiring: Json | null;
          new_wiring: Json | null;
          roi: Json | null;
          engineer_note: string | null;
          confidence: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          original_part_number: string;
          original_name: string;
          manufacturer?: string | null;
          quantity?: number;
          lifecycle: Lifecycle;
          recommended_part_number?: string | null;
          recommended_name?: string | null;
          recommended_product_id?: string | null;
          old_physical?: Json | null;
          new_physical?: Json | null;
          old_wiring?: Json | null;
          new_wiring?: Json | null;
          roi?: Json | null;
          engineer_note?: string | null;
          confidence?: number;
        };
        Update: Partial<Database['public']['Tables']['bom_items']['Insert']>;
        Relationships: [];
      };
    };
  };
}
